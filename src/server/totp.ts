import crypto from 'crypto';

/**
 * Pure Node.js RFC 6238 TOTP (2FA), scrypt Password Hashing and HMAC-SHA256 Session Token Engine.
 * Zero native dependencies so deployments on Azure Linux App Service run cleanly out of the box.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// Ephemeral fallback key if SESSION_SECRET env var is unset (never hardcoded)
const SESSION_SIGNING_KEY =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, timestampMs = Date.now(), stepSec = 30, digits = 6): string {
  const counter = Math.floor(timestampMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const key = decodeBase32(secret);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % Math.pow(10, digits);
  return String(otp).padStart(digits, '0');
}

export function verifyTotpCode(secret: string, token: string, windowSteps = 1): boolean {
  const cleaned = token.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;
  const now = Date.now();
  for (let step = -windowSteps; step <= windowSteps; step++) {
    const expected = generateTotpCode(secret, now + step * 30000);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(cleaned, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(email: string, secret: string, issuer = 'CSDM Enterprise Governance'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface ImpersonatorClaim {
  id: string;
  email: string;
  role: string;
}

export interface SessionTokenPayload {
  sub: string; // userId
  email: string;
  role: string;
  mfaVerified: boolean;
  /** How the session was obtained; demo sessions are refused once demo login is switched off. */
  authMethod?: 'entra' | 'demo';
  /** When the user actually signed in (seconds). Renewals keep it; the absolute cap counts from it. */
  authTime?: number;
  /** Session id shared by all renewals of one sign-in; logout revokes it. */
  sid?: string;
  /** Present when an administrator is actively impersonating another approved user. */
  impersonatedBy?: ImpersonatorClaim;
  iat: number;
  exp: number;
}

/**
 * Sessions slide: each token is valid for 8 hours (SESSION_IDLE_SEC). While the user is active the
 * client renews it (POST /auth/session/extend), so the 8 hours count from the last activity.
 * A safety cap (SESSION_ABSOLUTE_MAX_HOURS, default 12, 0 = no cap) limits how long one sign-in
 * can be stretched; after it the user signs in again.
 */
export const SESSION_IDLE_SEC = 8 * 60 * 60;
/** Back-compat name: the per-token lifetime. */
export const SESSION_MAX_AGE_SEC = SESSION_IDLE_SEC;
export const DEFAULT_SESSION_ABSOLUTE_MAX_HOURS = 12;

/** Absolute cap in seconds, or 0 for none. Invalid values fall back to the default. */
export function sessionAbsoluteMaxSec(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.SESSION_ABSOLUTE_MAX_HOURS || '').trim();
  if (raw === '') return DEFAULT_SESSION_ABSOLUTE_MAX_HOURS * 3600;
  const h = Number(raw);
  if (!Number.isFinite(h) || h < 0) return DEFAULT_SESSION_ABSOLUTE_MAX_HOURS * 3600;
  if (h === 0) return 0;
  return Math.max(h, 8) * 3600; // never shorter than one idle window
}

function sign(payload: SessionTokenPayload): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const bodyB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(`${headerB64}.${bodyB64}`)
    .digest('base64url');
  return `${headerB64}.${bodyB64}.${sig}`;
}

function capExp(authTime: number, exp: number): number {
  const cap = sessionAbsoluteMaxSec();
  return cap > 0 ? Math.min(exp, authTime + cap) : exp;
}

export function signSessionToken(
  payload: Omit<SessionTokenPayload, 'iat' | 'exp' | 'authTime'>,
  ttlSec = SESSION_IDLE_SEC,
): string {
  ttlSec = Math.min(ttlSec, SESSION_IDLE_SEC);
  const now = Math.floor(Date.now() / 1000);
  return sign({ ...payload, sid: crypto.randomBytes(12).toString('base64url'), authTime: now, iat: now, exp: capExp(now, now + ttlSec) });
}

/**
 * Mints a scoped session token for an administrator impersonating another approved user.
 * Keeps original authMethod, authTime and sid so impersonation never bypasses the absolute cap or logout revocation.
 */
export function signImpersonatedSessionToken(
  current: SessionTokenPayload,
  target: { id: string; email: string; role: string },
  admin: { id: string; email: string; role: string },
): { token: string; payload: SessionTokenPayload } | null {
  const now = Math.floor(Date.now() / 1000);
  const authTime = current.authTime ?? current.iat;
  const exp = capExp(authTime, now + SESSION_IDLE_SEC);
  if (exp <= now) return null;
  const payload: SessionTokenPayload = {
    sub: target.id,
    email: target.email,
    role: target.role,
    mfaVerified: current.mfaVerified,
    authMethod: current.authMethod,
    authTime,
    sid: current.sid || crypto.randomBytes(12).toString('base64url'),
    impersonatedBy: { id: admin.id, email: admin.email, role: admin.role },
    iat: now,
    exp,
  };
  return { token: sign(payload), payload };
}

/** Restores the original administrator session token when exiting impersonation. */
export function restoreAdminSessionToken(
  current: SessionTokenPayload,
  admin: { id: string; email: string; role: string },
): { token: string; payload: SessionTokenPayload } | null {
  const now = Math.floor(Date.now() / 1000);
  const authTime = current.authTime ?? current.iat;
  const exp = capExp(authTime, now + SESSION_IDLE_SEC);
  if (exp <= now) return null;
  const payload: SessionTokenPayload = {
    sub: admin.id,
    email: admin.email,
    role: admin.role,
    mfaVerified: current.mfaVerified,
    authMethod: current.authMethod,
    authTime,
    sid: current.sid || crypto.randomBytes(12).toString('base64url'),
    iat: now,
    exp,
  };
  return { token: sign(payload), payload };
}

/**
 * New token for an active session: 8 more hours from now, same sign-in time, capped at
 * authTime + absolute max. Returns null when the session can no longer be extended.
 */
export function renewSessionToken(current: SessionTokenPayload): { token: string; payload: SessionTokenPayload } | null {
  const now = Math.floor(Date.now() / 1000);
  const authTime = current.authTime ?? current.iat;
  const exp = capExp(authTime, now + SESSION_IDLE_SEC);
  if (exp <= now) return null;
  const payload: SessionTokenPayload = {
    sub: current.sub,
    email: current.email,
    role: current.role,
    mfaVerified: current.mfaVerified,
    authMethod: current.authMethod,
    authTime,
    sid: current.sid,
    ...(current.impersonatedBy ? { impersonatedBy: current.impersonatedBy } : {}),
    iat: now,
    exp,
  };
  return { token: sign(payload), payload };
}

export type SessionCheck =
  | { ok: true; payload: SessionTokenPayload }
  | { ok: false; reason: 'expired' | 'invalid' };

/** Verifies signature, the 8-hour window of this token and the absolute cap from sign-in. */
export function checkSessionToken(token: string): SessionCheck {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { ok: false, reason: 'invalid' };
    const [headerB64, bodyB64, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SIGNING_KEY)
      .update(`${headerB64}.${bodyB64}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'invalid' };
    const parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as SessionTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(parsed.iat) || !Number.isFinite(parsed.exp)) return { ok: false, reason: 'invalid' };
    if (parsed.exp - parsed.iat > SESSION_IDLE_SEC) return { ok: false, reason: 'invalid' };
    if (parsed.exp <= now || now - parsed.iat >= SESSION_IDLE_SEC) return { ok: false, reason: 'expired' };
    const cap = sessionAbsoluteMaxSec();
    if (cap > 0 && now - (parsed.authTime ?? parsed.iat) >= cap) return { ok: false, reason: 'expired' };
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const r = checkSessionToken(token);
  return r.ok ? r.payload : null;
}
