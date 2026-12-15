/**
 * Server side of form autosave.
 *
 * Forms now save every change on their own (no Save / Discard buttons), so the API sees many
 * small PATCH requests and, for new records, one POST followed by PATCHes. Two things make that
 * safe:
 *
 *  1. Strict field validation for PATCH bodies (parsePatch). Only listed fields are accepted, each
 *     is type-checked and a bad value is answered with 400 and the field name so the form can show
 *     the message next to the input. Nothing is written when any field is rejected.
 *  2. Idempotent creates. The client sends an Idempotency-Key header with a POST. If a record with
 *     that key, created by the same user, already exists, the route answers 200 with that record
 *     instead of creating a second one, so a retried POST (lost response, flaky network) can never
 *     duplicate a record. The key is stored on the record itself, so it survives restarts and works
 *     with every storage backend.
 *
 * Nothing in here talks to ServiceNow: autosave only ever writes to the app's own database.
 */
import type { Request, Response } from 'express';

const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;

export type KeyResult = { ok: true; key: string | null } | { ok: false; message: string };

/** Reads the Idempotency-Key header. Absent is fine (old clients); malformed is a 400. */
export function readIdempotencyKey(req: Request): KeyResult {
  const raw = req.headers['idempotency-key'];
  if (raw === undefined) return { ok: true, key: null };
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (typeof v !== 'string' || !KEY_RE.test(v)) {
    return { ok: false, message: 'Idempotency-Key must be 8-80 letters, digits, "-" or "_".' };
  }
  return { ok: true, key: v };
}

/** The value stored on the record: scoped to the user, so one user's key never matches another's. */
export function scopedIdempotencyKey(userId: string, key: string): string {
  return `${userId}:${key}`;
}

export function findIdempotentReplay<T extends { idempotencyKey?: string }>(
  list: readonly T[],
  userId: string,
  key: string | null,
): T | undefined {
  if (!key) return undefined;
  const scoped = scopedIdempotencyKey(userId, key);
  return list.find((r) => r.idempotencyKey === scoped);
}

/**
 * Common start of every create route: reads the key and if this create already happened answers
 * with the stored record. Returns undefined when the route should go on and create; otherwise the
 * response has been sent.
 */
export function handleIdempotentCreate<T extends { idempotencyKey?: string }>(
  req: Request,
  res: Response,
  list: readonly T[],
  userId: string,
): { key: string | null } | undefined {
  const k = readIdempotencyKey(req);
  if (k.ok === false) {
    res.status(400).json({ success: false, message: k.message });
    return undefined;
  }
  const existing = findIdempotentReplay(list, userId, k.key);
  if (existing) {
    res.status(200).json({ success: true, data: existing, replayed: true });
    return undefined;
  }
  return { key: k.key };
}

export function sendFieldError(res: Response, status: number, field: string | null, message: string) {
  res.status(status).json({ success: false, message, ...(field ? { field } : {}) });
}

// ---------------------------------------------------------------------------------------------
// PATCH body validation
// ---------------------------------------------------------------------------------------------

export type FieldSpec =
  | { kind: 'string'; label: string; max?: number; required?: boolean; trim?: boolean }
  | { kind: 'enum'; label: string; values: readonly (string | number)[] }
  | { kind: 'int'; label: string; min: number; max: number }
  | { kind: 'number'; label: string; min: number; max?: number }
  | { kind: 'date'; label: string; nullable?: boolean }
  | { kind: 'stringList'; label: string; maxItems?: number; maxLen?: number }
  | { kind: 'ref'; label: string; nullable?: boolean }
  | { kind: 'email'; label: string }
  | { kind: 'url'; label: string }
  | { kind: 'boolean'; label: string };

export type PatchSpec = Record<string, FieldSpec>;

export type PatchResult =
  | { ok: true; values: Record<string, unknown>; fields: string[] }
  | { ok: false; field: string; message: string };

const DEFAULT_MAX = 2000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REF_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isIsoDate(v: string): boolean {
  return ISO_DATE_RE.test(v) && !Number.isNaN(Date.parse(v));
}

/**
 * Validates the fields of `body` named in `spec`. Fields not in the spec are ignored (as before).
 * Returns the cleaned values, or the first field that is wrong.
 */
export function parsePatch(body: unknown, spec: PatchSpec): PatchResult {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, field: '', message: 'Request body must be a JSON object.' };
  }
  const src = body as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  for (const [field, s] of Object.entries(spec)) {
    if (!(field in src) || src[field] === undefined) continue;
    const v = src[field];
    const bad = (message: string): PatchResult => ({ ok: false, field, message });
    switch (s.kind) {
      case 'string': {
        if (typeof v !== 'string') return bad(`${s.label} must be text.`);
        const t = s.trim === false ? v : v.trim();
        if (s.required && !t) return bad(`${s.label} is required.`);
        const max = s.max ?? DEFAULT_MAX;
        if (t.length > max) return bad(`${s.label} must be ${max} characters or fewer.`);
        values[field] = t;
        break;
      }
      case 'enum': {
        if (!s.values.includes(v as any)) return bad(`${s.label} must be one of: ${s.values.join(', ')}.`);
        values[field] = v;
        break;
      }
      case 'int': {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < s.min || v > s.max) {
          return bad(`${s.label} must be a whole number from ${s.min} to ${s.max}.`);
        }
        values[field] = v;
        break;
      }
      case 'number': {
        const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
        if (typeof n !== 'number' || !Number.isFinite(n) || n < s.min || (s.max !== undefined && n > s.max)) {
          return bad(`${s.label} must be a number of ${s.min} or more${s.max !== undefined ? ` and at most ${s.max}` : ''}.`);
        }
        values[field] = n;
        break;
      }
      case 'date': {
        if ((v === null || v === '') && s.nullable) {
          values[field] = null;
          break;
        }
        if (typeof v !== 'string' || !isIsoDate(v)) return bad(`${s.label} must be a valid YYYY-MM-DD date.`);
        values[field] = v;
        break;
      }
      case 'stringList': {
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return bad(`${s.label} must be a list of text lines.`);
        const maxItems = s.maxItems ?? 100;
        const maxLen = s.maxLen ?? 500;
        if (v.length > maxItems) return bad(`${s.label} can have at most ${maxItems} lines.`);
        const list = (v as string[]).map((x) => x.trim()).filter(Boolean);
        if (list.some((x) => x.length > maxLen)) return bad(`Each line of ${s.label} must be ${maxLen} characters or fewer.`);
        values[field] = list;
        break;
      }
      case 'ref': {
        if ((v === null || v === '') && s.nullable) {
          values[field] = null;
          break;
        }
        if (typeof v !== 'string' || !REF_RE.test(v)) return bad(`${s.label} is not a valid reference.`);
        values[field] = v;
        break;
      }
      case 'email': {
        if (typeof v !== 'string') return bad(`${s.label} must be text.`);
        const t = v.trim();
        if (t && (t.length > 254 || !EMAIL_RE.test(t))) return bad(`${s.label} must be a valid email address.`);
        values[field] = t;
        break;
      }
      case 'url': {
        if (typeof v !== 'string') return bad(`${s.label} must be text.`);
        const t = v.trim();
        if (t && t !== 'https://') {
          let u: URL | null = null;
          try {
            u = new URL(t);
          } catch {
            u = null;
          }
          if (!u || u.protocol !== 'https:' || t.length > 500) return bad(`${s.label} must be an https:// address.`);
        }
        values[field] = t === 'https://' ? '' : t;
        break;
      }
      case 'boolean': {
        if (typeof v !== 'boolean') return bad(`${s.label} must be true or false.`);
        values[field] = v;
        break;
      }
    }
  }
  return { ok: true, values, fields: Object.keys(values) };
}

/** parsePatch, then on failure sends the 400 itself. Returns the values, or undefined if it answered. */
export function parsePatchOrReply(
  res: Response,
  body: unknown,
  spec: PatchSpec,
): { values: Record<string, unknown>; fields: string[] } | undefined {
  const r = parsePatch(body, spec);
  if (r.ok === false) {
    sendFieldError(res, 400, r.field || null, r.message);
    return undefined;
  }
  return { values: r.values, fields: r.fields };
}
