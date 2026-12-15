import crypto from 'crypto';
import { getServerRootKey } from './vaultKey';
import {
  formatCorrelationToken,
  isCorrelationToken,
  isPiiFieldName,
  scrubPiiText
} from '../services/piiMasking';

const USER_REFERENCE_FIELDS = new Set([
  'owned_by',
  'assigned_to',
  'author',
  'sys_user',
  'user',
  'subscriber',
  'caller_id',
  'opened_by',
  'requested_by',
  'managed_by',
  'supported_by',
  'change_manager',
  'sys_created_by',
  'sys_updated_by'
]);

const TEXT_SCRUB_FIELDS = new Set([
  'short_description',
  'description',
  'comments',
  'work_notes',
  'summary',
  'notes',
  'close_notes',
  'resolution_notes'
]);

function extractRawScalar(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const dv = obj.display_value !== undefined ? String(obj.display_value).trim() : '';
    const raw = obj.value !== undefined ? String(obj.value).trim() : '';
    return raw || dv;
  }
  return '';
}

export function tokenizeUserCorrelationId(
  rawIdentifier: string,
  tenantId = 'global-default'
): string {
  const normalized = String(rawIdentifier || '').trim().toLowerCase();
  if (!normalized) return '';
  if (isCorrelationToken(normalized)) return normalized;
  if (
    normalized === 'unassigned' ||
    normalized === 'unknown' ||
    normalized === 'system' ||
    normalized === 'none'
  ) {
    return normalized;
  }
  const scope = String(tenantId || 'global-default').trim() || 'global-default';
  const digest = crypto
    .createHmac('sha256', getServerRootKey())
    .update(`pii-correlation-v1:${scope}:${normalized}`)
    .digest('hex');
  return formatCorrelationToken(digest.slice(0, 16));
}

export function sanitizeRawRecordForPii(
  record: Record<string, unknown>,
  tenantId = 'global-default'
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record || {})) {
    const lowerKey = key.toLowerCase();
    if (isPiiFieldName(lowerKey)) {
      continue;
    }
    if (USER_REFERENCE_FIELDS.has(lowerKey)) {
      const scalar = extractRawScalar(value);
      sanitized[key] = scalar ? tokenizeUserCorrelationId(scalar, tenantId) : '';
      continue;
    }
    if (typeof value === 'string') {
      sanitized[key] = TEXT_SCRUB_FIELDS.has(lowerKey) ? scrubPiiText(value) : scrubPiiText(value);
      continue;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>;
      if ('display_value' in obj || 'value' in obj) {
        const dv = obj.display_value !== undefined ? scrubPiiText(String(obj.display_value)) : '';
        const rv = obj.value !== undefined ? scrubPiiText(String(obj.value)) : '';
        sanitized[key] = { ...obj, display_value: dv, value: rv };
        continue;
      }
    }
    sanitized[key] = value;
  }
  return sanitized;
}
