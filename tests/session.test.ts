/**
 * Sliding 8-hour sessions with an absolute cap (default 12 h). Entra and demo sessions alike.
 * Time is mocked; no server.
 */
import './helpers/isolatedDataDir.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  signSessionToken,
  signImpersonatedSessionToken,
  restoreAdminSessionToken,
  checkSessionToken,
  renewSessionToken,
  sessionAbsoluteMaxSec,
  SESSION_IDLE_SEC,
} from '../src/server/totp.ts';
import { requireAuth } from '../src/server/enterpriseRoutes.ts';
import { enterpriseDb } from '../src/server/database.ts';

before(async () => {
  await enterpriseDb.init();
});

after(async () => {
  await enterpriseDb.close();
});

const HOUR = 3600 * 1000;
const START = Date.UTC(2026, 0, 1, 9, 0, 0);
const payloadOf = (t: string) => (checkSessionToken(t) as any).payload;

function withCap(value: string | undefined, fn: () => void) {
  const saved = process.env.SESSION_ABSOLUTE_MAX_HOURS;
  if (value === undefined) delete process.env.SESSION_ABSOLUTE_MAX_HOURS;
  else process.env.SESSION_ABSOLUTE_MAX_HOURS = value;
  try {
    fn();
  } finally {
    if (saved === undefined) delete process.env.SESSION_ABSOLUTE_MAX_HOURS;
    else process.env.SESSION_ABSOLUTE_MAX_HOURS = saved;
  }
}

test('cap setting: default 12 h, 0 = none, never below one 8 h window, junk = default', () => {
  assert.equal(sessionAbsoluteMaxSec({}), 12 * 3600);
  assert.equal(sessionAbsoluteMaxSec({ SESSION_ABSOLUTE_MAX_HOURS: '0' }), 0);
  assert.equal(sessionAbsoluteMaxSec({ SESSION_ABSOLUTE_MAX_HOURS: '48' }), 48 * 3600);
  assert.equal(sessionAbsoluteMaxSec({ SESSION_ABSOLUTE_MAX_HOURS: '2' }), 8 * 3600);
  assert.equal(sessionAbsoluteMaxSec({ SESSION_ABSOLUTE_MAX_HOURS: 'abc' }), 12 * 3600);
});

test('without activity a session ends 8 hours after sign-in', (t) => {
  withCap(undefined, () => {
    let now = START;
    t.mock.method(Date, 'now', () => now);
    for (const authMethod of ['entra', 'demo'] as const) {
      now = START;
      const token = signSessionToken({ sub: 'u', email: 'e', role: 'admin', mfaVerified: true, authMethod }, 7 * 24 * 3600);
      assert.equal(payloadOf(token).exp - payloadOf(token).iat, SESSION_IDLE_SEC, 'ttl capped at 8 h');
      now = START + 8 * HOUR - 1000;
      assert.ok(checkSessionToken(token).ok, `${authMethod}: valid at 7:59:59`);
      now = START + 8 * HOUR;
      assert.deepEqual(checkSessionToken(token), { ok: false, reason: 'expired' }, `${authMethod}: expired at 8:00`);
    }
  });
});

test('activity renews: 8 hours count from the last renewal, sign-in time and session id are kept', (t) => {
  withCap('48', () => {
    let now = START;
    t.mock.method(Date, 'now', () => now);
    const first = signSessionToken({ sub: 'u', email: 'e', role: 'viewer', mfaVerified: true, authMethod: 'entra' });
    now = START + 7 * HOUR; // active at 7 h
    const r = renewSessionToken(payloadOf(first))!;
    assert.equal(r.payload.authTime, START / 1000);
    assert.equal(r.payload.sid, payloadOf(first).sid);
    assert.equal(r.payload.exp, (START + 15 * HOUR) / 1000);
    now = START + 14 * HOUR;
    assert.ok(checkSessionToken(r.token).ok, 'renewed token valid at 14 h');
    assert.equal(checkSessionToken(first).ok, false, 'old token still ends at 8 h');
  });
});

test('the absolute cap (12 h default) stops renewals; 0 removes the cap', (t) => {
  let now = START;
  t.mock.method(Date, 'now', () => now);
  withCap(undefined, () => {
    let token = signSessionToken({ sub: 'u', email: 'e', role: 'viewer', mfaVerified: true });
    now = START + 5 * HOUR;
    token = renewSessionToken(payloadOf(token))!.token;
    assert.equal(payloadOf(token).exp, (START + 12 * HOUR) / 1000, 'renewal at 5 h is capped at 12 h');
    now = START + 11 * HOUR;
    token = renewSessionToken(payloadOf(token))!.token;
    assert.equal(payloadOf(token).exp, (START + 12 * HOUR) / 1000, 'renewal at 11 h still ends at 12 h');
    now = START + 12 * HOUR - 1000;
    assert.ok(checkSessionToken(token).ok);
    now = START + 12 * HOUR;
    assert.deepEqual(checkSessionToken(token), { ok: false, reason: 'expired' });
    assert.equal(renewSessionToken(payloadOf(token) ?? { sub: 'u', email: 'e', role: 'viewer', mfaVerified: true, authTime: START / 1000, iat: START / 1000, exp: 0 }), null, 'no renewal past the cap');
  });
  withCap('0', () => {
    now = START;
    let token = signSessionToken({ sub: 'u', email: 'e', role: 'viewer', mfaVerified: true });
    for (let h = 7; h <= 70; h += 7) {
      now = START + h * HOUR;
      token = renewSessionToken(payloadOf(token))!.token;
    }
    now = START + 77 * HOUR - 1000;
    assert.ok(checkSessionToken(token).ok, 'no cap: still signed in after ~3 days of activity');
  });
});

test('tampered or garbage tokens are invalid, not expired', () => {
  const token = signSessionToken({ sub: 'u', email: 'e', role: 'viewer', mfaVerified: true });
  const [h, b, s] = token.split('.');
  const longer = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(b, 'base64url').toString()), exp: 4102444800 })).toString('base64url');
  assert.deepEqual(checkSessionToken(`${h}.${longer}.${s}`), { ok: false, reason: 'invalid' });
  assert.deepEqual(checkSessionToken('nope'), { ok: false, reason: 'invalid' });
});

test('API answers an idle-expired session with 401 SESSION_EXPIRED and a re-sign-in message', (t) => {
  const user = enterpriseDb.getState().users.find((u) => u.status === 'approved')!;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const token = signSessionToken({ sub: user.id, email: user.email, role: user.role, mfaVerified: true, authMethod: 'entra' });
  const call = () => {
    let status = 0;
    let body: any = null;
    let nextCalled = false;
    const req: any = { headers: { authorization: `Bearer ${token}` } };
    const res: any = { status: (c: number) => ((status = c), res), json: (b: any) => ((body = b), res) };
    requireAuth(req, res, () => (nextCalled = true));
    return { status, body, nextCalled };
  };
  assert.equal(call().nextCalled, true);
  now += 8 * HOUR;
  const r = call();
  assert.equal(r.nextCalled, false);
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'SESSION_EXPIRED');
  assert.match(r.body.message, /sign in again/);
});

test('impersonation tokens keep authTime and sid, survive renewal and strip claim on restore', (t) => {
  withCap(undefined, () => {
    let now = START;
    t.mock.method(Date, 'now', () => now);
    const adminToken = signSessionToken({
      sub: 'admin-1',
      email: 'admin@example.com',
      role: 'admin',
      mfaVerified: true,
      authMethod: 'entra',
    });
    const adminPayload = payloadOf(adminToken);

    now = START + 2 * HOUR;
    const imp = signImpersonatedSessionToken(
      adminPayload,
      { id: 'viewer-1', email: 'viewer@example.com', role: 'viewer' },
      { id: 'admin-1', email: 'admin@example.com', role: 'admin' },
    )!;
    assert.ok(imp);
    assert.equal(imp.payload.sub, 'viewer-1');
    assert.equal(imp.payload.role, 'viewer');
    assert.equal(imp.payload.authTime, adminPayload.authTime);
    assert.equal(imp.payload.sid, adminPayload.sid);
    assert.deepEqual(imp.payload.impersonatedBy, { id: 'admin-1', email: 'admin@example.com', role: 'admin' });

    now = START + 5 * HOUR;
    const renewed = renewSessionToken(imp.payload)!;
    assert.deepEqual(renewed.payload.impersonatedBy, { id: 'admin-1', email: 'admin@example.com', role: 'admin' });
    assert.equal(renewed.payload.exp, (START + 12 * HOUR) / 1000);

    const restored = restoreAdminSessionToken(renewed.payload, {
      id: 'admin-1',
      email: 'admin@example.com',
      role: 'admin',
    })!;
    assert.equal(restored.payload.sub, 'admin-1');
    assert.equal(restored.payload.role, 'admin');
    assert.equal(restored.payload.impersonatedBy, undefined);
    assert.equal(restored.payload.sid, adminPayload.sid);
    assert.equal(restored.payload.authTime, adminPayload.authTime);

    now = START + 12 * HOUR;
    assert.equal(
      signImpersonatedSessionToken(
        adminPayload,
        { id: 'viewer-1', email: 'viewer@example.com', role: 'viewer' },
        { id: 'admin-1', email: 'admin@example.com', role: 'admin' },
      ),
      null,
      'cannot impersonate past the absolute session cap',
    );
  });
});

