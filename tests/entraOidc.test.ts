/**
 * Entra ID OIDC: ID token validation, role mapping, config checks and the full
 * login -> callback -> session flow, all with locally minted RS256 tokens and a mocked token
 * endpoint. Nothing here talks to Microsoft.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet, type JWTVerifyGetKey } from 'jose';
import {
  loadEntraConfig,
  validateIdToken,
  mapEntraRole,
  createEntraHandlers,
  buildAuthorizeUrl,
  EntraAuthError,
  TX_COOKIE,
  HANDOFF_COOKIE,
  DEFAULT_ROLE_MAP,
  type EntraConfig,
  type FetchLike,
  type EntraUserIdentity,
} from '../src/server/entraOidc.ts';

const TENANT = '11111111-2222-4333-8444-555555555555';
const OTHER_TENANT = '99999999-2222-4333-8444-555555555555';
const CLIENT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const OID = '0f0f0f0f-1111-4222-8333-444444444444';
const NONCE = 'nonce-abc-123';
const BASE_ENV = {
  ENTRA_TENANT_ID: TENANT,
  ENTRA_CLIENT_ID: CLIENT,
  APP_URL: 'https://ci-compass.example.test',
  ENTRA_CLIENT_SECRET: 'test-only-not-a-secret',
  SESSION_SECRET: 'test-session-secret',
  NODE_ENV: 'production',
};

let cfg: EntraConfig;
let signingKey: CryptoKey;
let otherKey: CryptoKey;
let getKey: JWTVerifyGetKey;
const KID = 'test-kid-1';

function cfgFrom(env: Record<string, string>) {
  return loadEntraConfig(env as NodeJS.ProcessEnv);
}

async function mint(
  overrides: Record<string, unknown> = {},
  opts: { key?: CryptoKey; kid?: string; iss?: string; aud?: string; exp?: number; iat?: number } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { oid: OID, tid: TENANT, nonce: NONCE, name: 'Test User', preferred_username: 'test.user@example.test', roles: ['CICompass.Consultant'], ...overrides };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: opts.kid ?? KID, typ: 'JWT' })
    .setIssuer(opts.iss ?? `https://login.microsoftonline.com/${TENANT}/v2.0`)
    .setAudience(opts.aud ?? CLIENT)
    .setIssuedAt(opts.iat ?? now)
    .setExpirationTime(opts.exp ?? now + 3600)
    .sign(opts.key ?? signingKey);
}

async function rejects(p: Promise<unknown>, code: string) {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof EntraAuthError, `expected EntraAuthError, got ${e}`);
    assert.equal((e as EntraAuthError).code, code);
    return true;
  });
}

before(async () => {
  const r = cfgFrom(BASE_ENV);
  assert.deepEqual(r.errors, []);
  cfg = r.config!;
  const kp = await generateKeyPair('RS256', { extractable: true });
  signingKey = kp.privateKey as CryptoKey;
  otherKey = (await generateKeyPair('RS256')).privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(kp.publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
  getKey = createLocalJWKSet({ keys: [jwk] });
});

describe('ID token validation', () => {
  test('valid token is accepted and mapped to its app role', async () => {
    const claims = await validateIdToken(await mint(), cfg, getKey, NONCE);
    assert.equal(claims.oid, OID);
    assert.equal(mapEntraRole(claims, cfg.roleMap), 'cmdb_consultant');
  });

  test('expired token is rejected', async () => {
    const now = Math.floor(Date.now() / 1000);
    await rejects(validateIdToken(await mint({}, { iat: now - 7200, exp: now - 3600 }), cfg, getKey, NONCE), 'token_expired');
  });

  test('wrong audience is rejected', async () => {
    await rejects(validateIdToken(await mint({}, { aud: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), cfg, getKey, NONCE), 'wrong_audience');
  });

  test('wrong issuer (another tenant, v1 endpoint, or multi-tenant "common") is rejected', async () => {
    for (const iss of [
      `https://login.microsoftonline.com/${OTHER_TENANT}/v2.0`,
      `https://sts.windows.net/${TENANT}/`,
      'https://login.microsoftonline.com/common/v2.0',
    ]) {
      await rejects(validateIdToken(await mint({}, { iss }), cfg, getKey, NONCE), 'wrong_issuer');
    }
  });

  test('wrong signature is rejected (other key, same kid)', async () => {
    await rejects(validateIdToken(await mint({}, { key: otherKey }), cfg, getKey, NONCE), 'bad_signature');
  });

  test('token signed with an unknown kid is rejected', async () => {
    await rejects(validateIdToken(await mint({}, { key: otherKey, kid: 'unknown' }), cfg, getKey, NONCE), 'bad_signature');
  });

  test('tampered payload is rejected', async () => {
    const [h, , s] = (await mint()).split('.');
    const body = Buffer.from(JSON.stringify({ oid: OID, tid: TENANT, nonce: NONCE, roles: ['CICompass.Admin'], iss: cfg.issuer, aud: CLIENT, iat: 1, exp: 4102444800 })).toString('base64url');
    await rejects(validateIdToken(`${h}.${body}.${s}`, cfg, getKey, NONCE), 'bad_signature');
  });

  test('unsigned (alg none) and HMAC tokens are rejected', async () => {
    const now = Math.floor(Date.now() / 1000);
    const body = Buffer.from(JSON.stringify({ oid: OID, tid: TENANT, nonce: NONCE, iss: cfg.issuer, aud: CLIENT, iat: now, exp: now + 600 })).toString('base64url');
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${body}.`;
    await rejects(validateIdToken(none, cfg, getKey, NONCE), 'invalid_token');
    const hs = await new SignJWT({ oid: OID, tid: TENANT, nonce: NONCE })
      .setProtectedHeader({ alg: 'HS256', kid: KID })
      .setIssuer(cfg.issuer).setAudience(CLIENT).setIssuedAt().setExpirationTime('1h')
      .sign(new TextEncoder().encode('x'.repeat(32)));
    await assert.rejects(validateIdToken(hs, cfg, getKey, NONCE), EntraAuthError);
  });

  test('nonce mismatch and missing nonce are rejected', async () => {
    await rejects(validateIdToken(await mint(), cfg, getKey, 'some-other-nonce'), 'nonce_mismatch');
    await rejects(validateIdToken(await mint({ nonce: undefined }), cfg, getKey, NONCE), 'invalid_token');
  });

  test('tid that does not match the pinned tenant is rejected', async () => {
    await rejects(validateIdToken(await mint({ tid: OTHER_TENANT }), cfg, getKey, NONCE), 'wrong_tenant');
  });

  test('missing or malformed oid is rejected', async () => {
    await rejects(validateIdToken(await mint({ oid: undefined }), cfg, getKey, NONCE), 'invalid_token');
    await rejects(validateIdToken(await mint({ oid: 'not-a-guid' }), cfg, getKey, NONCE), 'invalid_token');
  });
});

describe('role mapping', () => {
  const c = (o: Record<string, unknown>) => ({ oid: OID, tid: TENANT, nonce: NONCE, ...o }) as any;

  test('missing role is refused (deny by default)', () => {
    assert.throws(() => mapEntraRole(c({}), DEFAULT_ROLE_MAP), (e: any) => e.code === 'missing_role');
    assert.throws(() => mapEntraRole(c({ roles: ['SomeOtherApp.Admin'] }), DEFAULT_ROLE_MAP), (e: any) => e.code === 'missing_role');
  });

  test('highest mapped role wins', () => {
    assert.equal(mapEntraRole(c({ roles: ['CICompass.Viewer', 'CICompass.Admin', 'CICompass.Consultant'] }), DEFAULT_ROLE_MAP), 'admin');
  });

  test('group object IDs can be mapped through ENTRA_ROLE_MAP', () => {
    const gid = '12345678-aaaa-4bbb-8ccc-1234567890ab';
    const r = cfgFrom({ ...BASE_ENV, ENTRA_ROLE_MAP: JSON.stringify({ [gid]: 'project_manager' }) });
    assert.deepEqual(r.errors, []);
    assert.equal(mapEntraRole(c({ groups: [gid] }), r.config!.roleMap), 'project_manager');
    // the default app-role names no longer apply once a custom map is set
    assert.throws(() => mapEntraRole(c({ roles: ['CICompass.Admin'] }), r.config!.roleMap), (e: any) => e.code === 'missing_role');
  });

  test('groups overage is refused with its own code', () => {
    assert.throws(
      () => mapEntraRole(c({ _claim_names: { groups: 'src1' }, _claim_sources: { src1: { endpoint: 'x' } } }), DEFAULT_ROLE_MAP),
      (e: any) => e.code === 'groups_overage',
    );
  });
});

describe('configuration', () => {
  test('not configured at all -> null, no errors', () => {
    assert.deepEqual(cfgFrom({}), { config: null, errors: [] });
  });

  test('half-configured or unsafe settings are refused', () => {
    const bad: Record<string, string>[] = [
      { ...BASE_ENV, ENTRA_TENANT_ID: 'common' },
      { ...BASE_ENV, ENTRA_TENANT_ID: 'contoso.onmicrosoft.com' },
      { ...BASE_ENV, ENTRA_CLIENT_ID: '' },
      { ...BASE_ENV, APP_URL: '' },
      { ...BASE_ENV, APP_URL: '', ENTRA_REDIRECT_URI: 'http://ci-compass.example.test/api/v1/auth/microsoft/callback' },
      { ...BASE_ENV, ENTRA_CLIENT_SECRET: '' },
      { ...BASE_ENV, SESSION_SECRET: '' },
      { ...BASE_ENV, ENTRA_ROLE_MAP: '{"x":"superuser"}' },
      { ...BASE_ENV, ENTRA_ROLE_MAP: 'not json' },
    ];
    for (const env of bad) {
      const r = cfgFrom(env);
      assert.equal(r.config, null, JSON.stringify(env));
      assert.ok(r.errors.length > 0);
      assert.ok(!r.errors.join(' ').includes('test-only-not-a-secret'), 'errors must not echo secrets');
    }
  });

  test('http redirect allowed only for localhost', () => {
    const r = cfgFrom({ ...BASE_ENV, APP_URL: '', ENTRA_REDIRECT_URI: 'http://localhost:3000/api/v1/auth/microsoft/callback', NODE_ENV: 'development' });
    assert.deepEqual(r.errors, []);
    assert.equal(r.config!.secureCookies, false);
  });

  test('managed identity federated credential satisfies the credential requirement', () => {
    const r = cfgFrom({ ...BASE_ENV, ENTRA_CLIENT_SECRET: '', ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID: '33333333-4444-4555-8666-777777777777' });
    assert.deepEqual(r.errors, []);
  });

  test('authorize URL carries PKCE S256, state and nonce and pins the tenant', () => {
    const u = new URL(buildAuthorizeUrl(cfg, { state: 's', nonce: 'n', codeChallenge: 'c' }));
    assert.equal(u.origin + u.pathname, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('code_challenge'), 'c');
    assert.equal(u.searchParams.get('state'), 's');
    assert.equal(u.searchParams.get('nonce'), 'n');
    assert.equal(u.searchParams.get('response_type'), 'code');
    assert.equal(u.searchParams.get('redirect_uri'), 'https://ci-compass.example.test/api/v1/auth/microsoft/callback');
  });
});

// ---------------------------------------------------------------- full flow over HTTP

describe('login -> callback -> session flow (mocked token endpoint)', () => {
  let server: http.Server;
  let base = '';
  let nextIdTokenClaims: Record<string, unknown> = {};
  let nextIdTokenOpts: Parameters<typeof mint>[1] = {};
  let tokenRequests: URLSearchParams[] = [];
  let miRequests: string[] = [];
  const signedIn: EntraUserIdentity[] = [];
  let blockSignIn = false;
  let activeCfg: EntraConfig;

  const fakeFetch: FetchLike = async (url, init) => {
    if (url.startsWith('http://169.254.')) {
      miRequests.push(url);
      return { ok: true, status: 200, json: async () => ({ access_token: 'mi-assertion-jwt', expires_on: String(Math.floor(Date.now() / 1000) + 3600) }) };
    }
    assert.equal(url, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
    const form = new URLSearchParams(init!.body!);
    tokenRequests.push(form);
    // Echo the nonce the app sent to Entra: tests read it from the authorize URL.
    return { ok: true, status: 200, json: async () => ({ id_token: await mint(nextIdTokenClaims, nextIdTokenOpts) }) };
  };

  function start(c: EntraConfig) {
    activeCfg = c;
    const handlers = createEntraHandlers({
      cfg: c,
      sessionSecret: 'flow-secret',
      fetchImpl: fakeFetch,
      getKey,
      signIn: (id) => {
        if (blockSignIn) return { ok: false, code: 'account_disabled' };
        signedIn.push(id);
        return { ok: true, token: `session-for-${id.oid}` };
      },
    });
    const app = express();
    app.get('/api/v1/auth/microsoft/login', (q, r) => handlers.login(q, r));
    app.get('/api/v1/auth/microsoft/callback', (q, r) => void handlers.callback(q, r));
    app.post('/api/v1/auth/microsoft/session', (q, r) => {
      const t = handlers.session(q, r);
      if (!t) return r.status(401).json({ ok: false });
      r.json({ token: t });
    });
    return new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as any).port}`;
        resolve();
      });
    });
  }

  before(async () => {
    await start(cfg);
  });
  after(() => server?.close());

  const cookieFrom = (r: Response, name: string) => {
    const all = r.headers.getSetCookie();
    const line = all.find((c) => c.startsWith(`${name}=`));
    return line ? { raw: line, value: line.split(';')[0].slice(name.length + 1) } : null;
  };

  async function beginLogin() {
    const r = await fetch(`${base}/api/v1/auth/microsoft/login`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location')!);
    const tx = cookieFrom(r, TX_COOKIE)!;
    assert.ok(tx, 'transaction cookie set');
    assert.match(tx.raw, /HttpOnly/);
    assert.match(tx.raw, /SameSite=Lax/);
    assert.match(tx.raw, /Secure/);
    return { loc, txCookie: `${TX_COOKIE}=${tx.value}` };
  }

  async function callback(qs: string, cookie?: string) {
    return fetch(`${base}/api/v1/auth/microsoft/callback?${qs}`, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  }

  test('happy path: PKCE verifier matches challenge, token validated, session handed off once', async () => {
    tokenRequests = [];
    const { loc, txCookie } = await beginLogin();
    const state = loc.searchParams.get('state')!;
    nextIdTokenClaims = { nonce: loc.searchParams.get('nonce'), roles: ['CICompass.Admin'] };
    nextIdTokenOpts = {};

    const cb = await callback(`code=auth-code-1&state=${state}`, txCookie);
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), 'https://ci-compass.example.test/?sso=complete');

    const form = tokenRequests[0];
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('code'), 'auth-code-1');
    assert.equal(form.get('client_secret'), 'test-only-not-a-secret');
    const verifier = form.get('code_verifier')!;
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    assert.equal(challenge, loc.searchParams.get('code_challenge'));

    assert.equal(signedIn.at(-1)!.role, 'admin');
    assert.equal(signedIn.at(-1)!.oid, OID);

    const handoff = cookieFrom(cb, HANDOFF_COOKIE)!;
    assert.match(handoff.raw, /HttpOnly/);
    const s1 = await fetch(`${base}/api/v1/auth/microsoft/session`, { method: 'POST', headers: { cookie: `${HANDOFF_COOKIE}=${handoff.value}` } });
    assert.equal(s1.status, 200);
    assert.equal((await s1.json()).token, `session-for-${OID}`);
    assert.match(s1.headers.getSetCookie().join(), new RegExp(`${HANDOFF_COOKIE}=;.*Max-Age=0`));
  });

  test('callback without the browser-bound cookie is refused (login CSRF)', async () => {
    const { loc } = await beginLogin();
    const cb = await callback(`code=x&state=${loc.searchParams.get('state')}`);
    assert.equal(cb.headers.get('location'), 'https://ci-compass.example.test/?sso_error=state_mismatch');
  });

  test('callback with a different state is refused', async () => {
    const { txCookie } = await beginLogin();
    const cb = await callback('code=x&state=forged', txCookie);
    assert.match(cb.headers.get('location')!, /sso_error=state_mismatch/);
  });

  test('forged transaction cookie is refused', async () => {
    const cb = await callback('code=x&state=abc', `${TX_COOKIE}=${Buffer.from('{"s":"abc","n":"n","v":"v","e":9999999999}').toString('base64url')}`);
    assert.match(cb.headers.get('location')!, /sso_error=state_mismatch/);
  });

  test('token without a CI Compass role never reaches sign-in', async () => {
    const before = signedIn.length;
    const { loc, txCookie } = await beginLogin();
    nextIdTokenClaims = { nonce: loc.searchParams.get('nonce'), roles: [] };
    const cb = await callback(`code=c&state=${loc.searchParams.get('state')}`, txCookie);
    assert.match(cb.headers.get('location')!, /sso_error=missing_role/);
    assert.equal(signedIn.length, before);
    assert.equal(cookieFrom(cb, HANDOFF_COOKIE), null);
  });

  test('replayed ID token from an earlier sign-in (old nonce) is refused', async () => {
    const { txCookie, loc } = await beginLogin();
    nextIdTokenClaims = { nonce: 'nonce-from-another-login', roles: ['CICompass.Admin'] };
    const cb = await callback(`code=c&state=${loc.searchParams.get('state')}`, txCookie);
    assert.match(cb.headers.get('location')!, /sso_error=sign_in_failed/);
  });

  test('expired / wrong-audience / bad-signature tokens from the token endpoint are refused', async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const opts of [{ exp: now - 3600, iat: now - 7200 }, { aud: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' }, { key: otherKey }]) {
      const { loc, txCookie } = await beginLogin();
      nextIdTokenClaims = { nonce: loc.searchParams.get('nonce'), roles: ['CICompass.Admin'] };
      nextIdTokenOpts = opts;
      const cb = await callback(`code=c&state=${loc.searchParams.get('state')}`, txCookie);
      assert.match(cb.headers.get('location')!, /sso_error=sign_in_failed/, JSON.stringify(Object.keys(opts)));
    }
    nextIdTokenOpts = {};
  });

  test('Entra error response (user cancelled) is reported as access_denied', async () => {
    const cb = await callback('error=access_denied&error_description=AADSTS65004%3A+User+declined');
    assert.match(cb.headers.get('location')!, /sso_error=access_denied/);
  });

  test('locally suspended account is refused even with a valid role', async () => {
    blockSignIn = true;
    const { loc, txCookie } = await beginLogin();
    nextIdTokenClaims = { nonce: loc.searchParams.get('nonce'), roles: ['CICompass.Admin'] };
    const cb = await callback(`code=c&state=${loc.searchParams.get('state')}`, txCookie);
    assert.match(cb.headers.get('location')!, /sso_error=account_disabled/);
    blockSignIn = false;
  });

  test('session endpoint without a handoff cookie returns 401', async () => {
    const r = await fetch(`${base}/api/v1/auth/microsoft/session`, { method: 'POST' });
    assert.equal(r.status, 401);
  });

  test('managed identity federated credential: client_assertion replaces the secret', async () => {
    server.close();
    const mi = cfgFrom({ ...BASE_ENV, ENTRA_CLIENT_SECRET: '', ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID: '33333333-4444-4555-8666-777777777777' });
    assert.deepEqual(mi.errors, []);
    process.env.IDENTITY_ENDPOINT = 'http://169.254.129.2:8081/msi/token';
    process.env.IDENTITY_HEADER = 'test-identity-header';
    try {
      await start(mi.config!);
      tokenRequests = [];
      miRequests = [];
      const { loc, txCookie } = await beginLogin();
      nextIdTokenClaims = { nonce: loc.searchParams.get('nonce'), roles: ['CICompass.Viewer'] };
      const cb = await callback(`code=c&state=${loc.searchParams.get('state')}`, txCookie);
      assert.match(cb.headers.get('location')!, /sso=complete/);
      const form = tokenRequests[0];
      assert.equal(form.get('client_secret'), null);
      assert.equal(form.get('client_assertion'), 'mi-assertion-jwt');
      assert.equal(form.get('client_assertion_type'), 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
      const miUrl = new URL(miRequests[0]);
      assert.equal(miUrl.searchParams.get('resource'), 'api://AzureADTokenExchange');
      assert.equal(miUrl.searchParams.get('client_id'), '33333333-4444-4555-8666-777777777777');
      assert.equal(activeCfg.managedIdentityClientId, '33333333-4444-4555-8666-777777777777');
    } finally {
      delete process.env.IDENTITY_ENDPOINT;
      delete process.env.IDENTITY_HEADER;
    }
  });
});
