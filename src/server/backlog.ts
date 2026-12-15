/**
 * Admin product backlog: work items for CI Compass itself (features, bugs, risks, decisions,
 * research), shown in Admin > Product Backlog.
 *
 * - Storage: the app's own database through enterpriseDb (JSON file or PostgreSQL, migration
 *   006_admin_backlog). The table is global like servicenow_write_settings: it holds product work,
 *   never customer data, so it has no tenant_id or RLS. Access control is the permission below.
 * - Access: every route needs a signed-in user with canManageBacklog (admins only). Checked on the
 *   server, so hiding the menu entry is not the only protection.
 * - Autosave: the page saves each change on its own (POST with Idempotency-Key, then PATCH of the
 *   changed fields), validated field by field like the other autosaved forms.
 * - Audit: create, update (changed fields and the status move), delete, seed and export are logged.
 * - Seed: the first time an admin opens the backlog, the sourced items in backlogSeed.ts are added
 *   once and a marker row records it. Deleted seed items never come back.
 * - Nothing here calls ServiceNow.
 */
import express, { type Response } from 'express';
import { enterpriseDb, newUuid } from './database.ts';
import { requireAuth, requirePermission, type AuthenticatedRequest } from './enterpriseRoutes.ts';
import { handleIdempotentCreate, parsePatch, scopedIdempotencyKey, sendFieldError, type PatchSpec } from './autosaveSupport.ts';
import { BACKLOG_SEED, BACKLOG_SEED_VERSION } from './backlogSeed.ts';
import {
  BACKLOG_PRIORITIES,
  BACKLOG_STATUSES,
  BACKLOG_TYPES,
  type BacklogItemRecord,
  type BacklogMetaRecord,
} from '../types/enterprise.ts';
import type { RelationalDatabaseState } from './database.ts';
import { backlogToCsv } from '../services/backlogCsv.ts';

export { backlogToCsv, csvCell } from '../services/backlogCsv.ts';

export const BACKLOG_META_ID = 'admin-backlog';
const QUARTER_RE = /^20\d{2}-Q[1-4]$/;
const TAG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_ITEMS = 2000;

export const BACKLOG_SPEC: PatchSpec = {
  title: { kind: 'string', label: 'Title', required: true, max: 200 },
  description: { kind: 'string', label: 'Description', max: 5000 },
  type: { kind: 'enum', label: 'Type', values: BACKLOG_TYPES },
  priority: { kind: 'enum', label: 'Priority', values: BACKLOG_PRIORITIES },
  status: { kind: 'enum', label: 'Status', values: BACKLOG_STATUSES },
  owner: { kind: 'string', label: 'Owner', max: 120 },
  targetQuarter: { kind: 'string', label: 'Target quarter', max: 7 },
  theme: { kind: 'string', label: 'Theme', max: 80 },
  tags: { kind: 'stringList', label: 'Tags', maxItems: 20, maxLen: 40 },
  sourceLabel: { kind: 'string', label: 'Source', max: 300 },
  sourceUrl: { kind: 'url', label: 'Source link' },
};

export type BacklogCheck = { ok: true; values: Partial<BacklogItemRecord>; fields: string[] } | { ok: false; field: string; message: string };

/** Validates a create or PATCH body: known fields only, each type-checked. */
export function checkBacklogBody(body: unknown): BacklogCheck {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const extra = Object.keys(body).find((k) => !(k in BACKLOG_SPEC));
    if (extra) return { ok: false, field: extra, message: `${extra} cannot be set here.` };
  }
  const r = parsePatch(body, BACKLOG_SPEC);
  if (r.ok === false) return r;
  const v = r.values as Partial<BacklogItemRecord>;
  if (typeof v.targetQuarter === 'string' && v.targetQuarter && !QUARTER_RE.test(v.targetQuarter)) {
    return { ok: false, field: 'targetQuarter', message: 'Target quarter must look like 2027-Q1, or be empty.' };
  }
  if (Array.isArray(v.tags)) {
    const tags = [...new Set(v.tags.map((t) => t.toLowerCase().replace(/\s+/g, '-')))];
    const bad = tags.find((t) => !TAG_RE.test(t));
    if (bad) return { ok: false, field: 'tags', message: `Tag "${bad}" may use only letters, digits and "-".` };
    v.tags = tags;
  }
  return { ok: true, values: v, fields: Object.keys(v) };
}

function items(state: RelationalDatabaseState): BacklogItemRecord[] {
  return (state.admin_backlog ||= []);
}

/**
 * Adds the sourced seed items once per database. Returns how many were added (0 when the seed
 * already ran). Items already present with the same seedKey are not added again.
 */
export function seedBacklogOnce(state: RelationalDatabaseState, userId: string, now = new Date().toISOString()): number {
  const meta = (state.admin_backlog_meta ||= []);
  if (meta.some((m) => m.id === BACKLOG_META_ID)) return 0;
  const list = items(state);
  const have = new Set(list.map((i) => i.seedKey).filter(Boolean));
  let added = 0;
  for (const s of BACKLOG_SEED) {
    if (have.has(s.seedKey)) continue;
    list.push({ id: newUuid(), ...s, tags: [...s.tags], createdBy: 'seed', createdAt: now, updatedBy: 'seed', updatedAt: now });
    added++;
  }
  const marker: BacklogMetaRecord = { id: BACKLOG_META_ID, seededAt: now, seededBy: userId, seedVersion: BACKLOG_SEED_VERSION, seededCount: added };
  meta.push(marker);
  return added;
}

function publicItem(it: BacklogItemRecord): Omit<BacklogItemRecord, 'idempotencyKey'> {
  const { idempotencyKey: _k, ...rest } = it;
  return rest;
}

function audit(req: AuthenticatedRequest, action: string, entityId: string, details: Record<string, unknown>) {
  enterpriseDb.appendAudit({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action,
    entityType: 'admin_backlog',
    entityId,
    details,
    ipAddress: req.ip || req.socket?.remoteAddress || '',
  });
}

function reply400(res: Response, r: { field: string; message: string }) {
  sendFieldError(res, 400, r.field || null, r.message);
}

export function createBacklogRouter(): express.Router {
  const router = express.Router();
  const guard = [requireAuth, requirePermission('canManageBacklog')] as const;

  router.get('/admin/backlog', ...guard, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const added = seedBacklogOnce(state, req.authUser!.id);
    if (added > 0) audit(req, 'BACKLOG_SEEDED', BACKLOG_META_ID, { items: added, seedVersion: BACKLOG_SEED_VERSION });
    const meta = (state.admin_backlog_meta || []).find((m) => m.id === BACKLOG_META_ID) || null;
    res.json({ success: true, data: items(state).map(publicItem), meta, seededNow: added });
  });

  router.post('/admin/backlog', ...guard, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const state = enterpriseDb.getState();
    const list = items(state);
    const idem = handleIdempotentCreate(req, res, list, user.id);
    if (!idem) return;
    const r = checkBacklogBody(req.body ?? {});
    if (r.ok === false) return reply400(res, r);
    if (!r.values.title) return reply400(res, { field: 'title', message: 'Title is required.' });
    if (list.length >= MAX_ITEMS) {
      res.status(409).json({ success: false, message: `The backlog holds at most ${MAX_ITEMS} items. Delete done items first.` });
      return;
    }
    const now = new Date().toISOString();
    const item: BacklogItemRecord = {
      id: newUuid(),
      title: '',
      description: '',
      type: 'feature',
      priority: 'medium',
      status: 'backlog',
      owner: '',
      targetQuarter: '',
      theme: '',
      tags: [],
      sourceLabel: '',
      sourceUrl: '',
      ...r.values,
      createdBy: user.id,
      createdAt: now,
      updatedBy: user.id,
      updatedAt: now,
      ...(idem.key ? { idempotencyKey: scopedIdempotencyKey(user.id, idem.key) } : {}),
    } as BacklogItemRecord;
    list.unshift(item);
    audit(req, 'BACKLOG_ITEM_CREATED', item.id, { title: item.title, type: item.type, status: item.status });
    res.status(201).json({ success: true, data: publicItem(item) });
  });

  router.patch('/admin/backlog/:id', ...guard, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const item = items(state).find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ success: false, message: 'Backlog item not found.' });
      return;
    }
    const r = checkBacklogBody(req.body ?? {});
    if (r.ok === false) return reply400(res, r);
    const changed = r.fields.filter((f) => JSON.stringify((item as any)[f]) !== JSON.stringify((r.values as any)[f]));
    if (changed.length) {
      const fromStatus = item.status;
      Object.assign(item, r.values);
      item.updatedBy = req.authUser!.id;
      item.updatedAt = new Date().toISOString();
      audit(req, 'BACKLOG_ITEM_UPDATED', item.id, {
        fields: changed,
        ...(changed.includes('status') ? { status: { from: fromStatus, to: item.status } } : {}),
      });
    }
    res.json({ success: true, data: publicItem(item) });
  });

  router.delete('/admin/backlog/:id', ...guard, (req: AuthenticatedRequest, res) => {
    const state = enterpriseDb.getState();
    const list = items(state);
    const idx = list.findIndex((i) => i.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ success: false, message: 'Backlog item not found.' });
      return;
    }
    const [gone] = list.splice(idx, 1);
    audit(req, 'BACKLOG_ITEM_DELETED', gone.id, { title: gone.title, seedKey: gone.seedKey || null });
    res.json({ success: true, data: { id: gone.id } });
  });

  // Export of the whole backlog. Filtering is done in the page; the server export is the full list.
  router.get('/admin/backlog/export', ...guard, (req: AuthenticatedRequest, res) => {
    const format = String(req.query.format || 'json').toLowerCase();
    if (format !== 'csv' && format !== 'json') {
      res.status(400).json({ success: false, message: 'format must be csv or json.' });
      return;
    }
    const list = items(enterpriseDb.getState()).map(publicItem) as BacklogItemRecord[];
    audit(req, 'BACKLOG_EXPORTED', BACKLOG_META_ID, { format, items: list.length });
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      res.setHeader('Content-Disposition', `attachment; filename="ci-compass-backlog-${stamp}.csv"`);
      res.type('text/csv; charset=utf-8').send(backlogToCsv(list));
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="ci-compass-backlog-${stamp}.json"`);
    res.json({ success: true, exportedAt: new Date().toISOString(), items: list });
  });

  return router;
}
