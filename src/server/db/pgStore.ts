/**
 * PostgreSQL unit of work for the app state.
 *
 * Each API request gets its own snapshot: the global tables (users, access requests, Azure
 * settings, review decisions, the latest audit entries) plus only the customer-owned rows of the
 * tenants the caller may see. The scope comes from app_tenants_for_user() and is applied
 * with SET LOCAL app.tenant_ids, which the row-level security policies read, so rows of
 * other tenants are never even returned by PostgreSQL.
 *
 * When the request answers, the snapshot is compared with what was loaded and only the changed
 * rows are written, in one transaction, under the same tenant scope (RLS WITH CHECK rejects a
 * write into any other tenant). Updates and deletes check the row version, so two requests
 * editing the same record cannot silently overwrite each other: the second gets HTTP 409.
 */
import pg from 'pg';
import type { RelationalDatabaseState } from '../database.ts';
import { buildPoolConfig, dbSchema, describeTarget, pgliteDataDir, resolveStorageBackend } from './config.ts';
import { createPglitePool } from './pgliteAdapter.ts';
import { CollectionName, TABLES, TableDef, TenantResolutionError, emptyState, rowPlacement } from './tables.ts';

const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export class StorageConflictError extends Error {
  status = 409;
}
export class StorageForbiddenError extends Error {
  status = 403;
}

interface LoadedRow {
  json: string;
  ord: number;
  version: number;
}

export interface Snapshot {
  state: RelationalDatabaseState;
  orig: Map<CollectionName, Map<string, LoadedRow>>;
  tenantIds: string[];
  userId: string | null;
}

interface PendingWrite {
  def: TableDef;
  op: 'insert' | 'update' | 'delete';
  key: string;
  doc?: unknown;
  ord?: number;
  version?: number;
  tenantId?: string | null;
  projectId?: string | null;
}

export function appRoleName(): string | null {
  const v = process.env.PG_APP_ROLE;
  if (v === undefined) return 'ci_compass_app';
  const t = v.trim();
  return t ? t : null;
}

export function createPool(url?: string, opts: { appRole?: string | null } = {}): pg.Pool {
  const role = opts.appRole === undefined ? appRoleName() : opts.appRole;
  if (role && !/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`PG_APP_ROLE "${role}" is not a plain role name`);

  if (!url && resolveStorageBackend() === 'pglite') {
    return createPglitePool({
      dataDir: pgliteDataDir(),
      schema: dbSchema(),
      appRole: role,
    });
  }

  const cfg = buildPoolConfig(url);
  // Set at connection start-up, so every query on every connection resolves tables in PG_SCHEMA
  // and (app pool) runs as the app role: row-level security applies, no DDL. A login that is not
  // a member of the role cannot connect at all.
  const startup = [`-c search_path=${dbSchema()}`];
  if (role) {
    startup.push(`-c role=${role}`);
  }
  cfg.options = startup.join(' ');
  const pool = new pg.Pool(cfg);
  pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  (pool as any).__target = describeTarget(cfg);
  return pool;
}

function loadSql(): string {
  return TABLES.map((d, i) => {
    const sel = `SELECT ${i} AS t, ${d.keyColumn}::text AS k, doc, ord, version FROM ${d.table}`;
    return d.loadLimit ? `(${sel} ORDER BY ord ASC LIMIT ${d.loadLimit})` : sel;
  }).join('\nUNION ALL\n') + '\nORDER BY t, ord';
}
const LOAD_SQL = loadSql();

export class PgStore {
  constructor(public readonly pool: pg.Pool) {}

  get target(): string {
    return (this.pool as any).__target || 'postgres';
  }

  async ping(): Promise<{ ok: boolean; schema: string | null }> {
    const r = await this.pool.query('SELECT max(version) AS v FROM schema_migrations');
    return { ok: true, schema: r.rows[0]?.v ?? null };
  }

  async isEmpty(): Promise<boolean> {
    // users is global (no RLS), so this needs no tenant scope.
    const r = await this.pool.query('SELECT NOT EXISTS (SELECT 1 FROM users) AS empty');
    return Boolean(r.rows[0]?.empty);
  }

  /** Load the snapshot a caller may see. userId null = global tables only. */
  async load(userId: string | null): Promise<Snapshot> {
    const uid = userId && SAFE_ID_RE.test(userId) ? userId : null;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      let tenantIds: string[] = [];
      if (uid) {
        const r = await client.query('SELECT app_tenants_for_user($1) AS t', [uid]);
        tenantIds = (r.rows[0]?.t as string[] | null) || [];
      }
      await client.query("SELECT set_config('app.tenant_ids', $1, true)", [tenantIds.join(',')]);
      const rows = (await client.query(LOAD_SQL)).rows as { t: number; k: string; doc: any; ord: number; version: number }[];
      await client.query('COMMIT');
      return this.buildSnapshot(rows, tenantIds, uid);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private buildSnapshot(
    rows: { t: number; k: string; doc: any; ord: number; version: number }[],
    tenantIds: string[],
    userId: string | null,
  ): Snapshot {
    const state = emptyState();
    const orig = new Map<CollectionName, Map<string, LoadedRow>>();
    for (const d of TABLES) orig.set(d.collection, new Map());
    for (const r of rows) {
      const def = TABLES[r.t];
      (state[def.collection] as any[]).push(r.doc);
      orig.get(def.collection)!.set(r.k, { json: JSON.stringify(r.doc), ord: Number(r.ord), version: Number(r.version) });
    }
    return { state, orig, tenantIds, userId };
  }

  /** Rows that differ between the snapshot and what was loaded. Throws on tenant errors. */
  diff(snap: Snapshot): PendingWrite[] {
    const writes: PendingWrite[] = [];
    const s = snap.state as any;
    const projectTenant = (pid: string): string | undefined => {
      const p = (s.projects as any[]).find((x) => x && String(x.id) === pid);
      return p?.customerId ? String(p.customerId) : undefined;
    };

    for (const def of TABLES) {
      const cur: any[] = Array.isArray(s[def.collection]) ? s[def.collection] : [];
      const orig = snap.orig.get(def.collection)!;
      const seen = new Set<string>();

      // Ordering: new rows get an ord between their nearest loaded neighbours, so the
      // app's array order (unshift = newest first, push = append) survives a reload.
      const ords: (number | undefined)[] = cur.map((row) => orig.get(def.keyOf(row))?.ord);
      const nextKnown: (number | undefined)[] = new Array(cur.length);
      let nk: number | undefined;
      for (let i = cur.length - 1; i >= 0; i--) {
        nextKnown[i] = nk;
        if (ords[i] !== undefined) nk = ords[i];
      }
      let prev: number | undefined;

      for (let i = 0; i < cur.length; i++) {
        const row = cur[i];
        const key = def.keyOf(row);
        if (!key) throw new TenantResolutionError(`${def.table}: record without a key`);
        if (seen.has(key)) continue; // duplicate key in the array: first one wins
        seen.add(key);
        const loaded = orig.get(key);
        const json = JSON.stringify(row);
        if (!loaded) {
          const next = nextKnown[i];
          const ord =
            prev === undefined && next === undefined ? 0 : prev === undefined ? next! - 1 : next === undefined ? prev + 1 : (prev + next) / 2;
          prev = ord;
          writes.push({ def, op: 'insert', key, doc: row, ord, ...rowPlacement(def, row, projectTenant) });
          continue;
        }
        prev = loaded.ord;
        if (loaded.json !== json && !def.appendOnly) {
          writes.push({ def, op: 'update', key, doc: row, version: loaded.version, ...rowPlacement(def, row, projectTenant) });
        }
      }
      if (!def.appendOnly && !def.loadLimit) {
        for (const [key, loaded] of orig) {
          if (!seen.has(key)) writes.push({ def, op: 'delete', key, version: loaded.version });
        }
      }
    }
    return writes;
  }

  /** Write the snapshot's changes. Returns false when there was nothing to write. */
  async flush(snap: Snapshot): Promise<boolean> {
    let writes: PendingWrite[];
    try {
      writes = this.diff(snap);
    } catch (err) {
      throw translatePgError(err);
    }
    if (writes.length === 0) return false;

    // A customer created in this request is a new tenant: allow writes into it and only it.
    const scope = new Set(snap.tenantIds);
    for (const w of writes) if (w.op === 'insert' && w.def.tenant.kind === 'self') scope.add(w.key);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET CONSTRAINTS ALL DEFERRED');
      await client.query("SELECT set_config('app.tenant_ids', $1, true)", [[...scope].join(',')]);
      // Inserts and updates in table order (parents first); deletes after them in reverse order
      // (children first). A child delete must come before its parent's, because ON DELETE CASCADE
      // runs at once even on deferred constraints and the child's own versioned DELETE would then
      // find no row and be reported as a conflict.
      const order = new Map(TABLES.map((d, i) => [d.table, i]));
      const upserts = writes.filter((w) => w.op !== 'delete');
      const deletes = writes
        .filter((w) => w.op === 'delete')
        .sort((a, b) => order.get(b.def.table)! - order.get(a.def.table)!);
      for (const w of [...upserts, ...deletes]) await this.apply(client, w);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw translatePgError(err);
    } finally {
      client.release();
    }
    this.rebase(snap);
    return true;
  }

  /** After a successful write, treat the current state as loaded (for a second flush). */
  private rebase(snap: Snapshot) {
    for (const def of TABLES) {
      const cur: any[] = Array.isArray((snap.state as any)[def.collection]) ? (snap.state as any)[def.collection] : [];
      const prevMap = snap.orig.get(def.collection)!;
      const next = new Map<string, LoadedRow>();
      let i = 0;
      for (const row of cur) {
        const key = def.keyOf(row);
        const was = prevMap.get(key);
        const json = JSON.stringify(row);
        next.set(key, { json, ord: was?.ord ?? i, version: was ? (was.json === json || def.appendOnly ? was.version : was.version + 1) : 1 });
        i++;
      }
      snap.orig.set(def.collection, next);
    }
  }

  private async apply(client: pg.PoolClient, w: PendingWrite) {
    const { def } = w;
    const hasTenant = def.tenant.kind !== 'global';
    const hasProject = def.tenant.kind === 'viaProject' || def.tenant.kind === 'customerField';
    const keyCol = def.keyColumn;
    if (w.op === 'insert') {
      const cols = [keyCol, 'doc', 'ord'];
      const vals: unknown[] = [w.key, JSON.stringify(w.doc), w.ord];
      if (hasTenant) {
        cols.push('tenant_id');
        vals.push(w.tenantId);
      }
      if (hasProject) {
        cols.push('project_id');
        vals.push(w.projectId);
      }
      const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
      await client.query(`INSERT INTO ${def.table} (${cols.join(', ')}) VALUES (${ph})`, vals);
      return;
    }
    if (w.op === 'update') {
      const sets = ['doc = $3', 'version = version + 1', 'updated_at = now()'];
      const vals: unknown[] = [w.key, w.version, JSON.stringify(w.doc)];
      if (hasTenant) {
        vals.push(w.tenantId);
        sets.push(`tenant_id = $${vals.length}`);
      }
      if (hasProject) {
        vals.push(w.projectId);
        sets.push(`project_id = $${vals.length}`);
      }
      const r = await client.query(`UPDATE ${def.table} SET ${sets.join(', ')} WHERE ${keyCol} = $1 AND version = $2`, vals);
      if (r.rowCount !== 1) throw new StorageConflictError(`${def.table} ${w.key} was changed by another request. Reload and try again.`);
      return;
    }
    const r = await client.query(`DELETE FROM ${def.table} WHERE ${keyCol} = $1 AND version = $2`, [w.key, w.version]);
    if (r.rowCount !== 1) throw new StorageConflictError(`${def.table} ${w.key} was changed by another request. Reload and try again.`);
  }

  /** Insert a whole state (seed or import). Runs as the given client, inside its transaction. */
  static async insertAll(
    client: pg.PoolClient,
    state: RelationalDatabaseState,
    opts: { upsert: boolean; log?: (m: string) => void },
  ): Promise<Record<string, { written: number; unchanged: number; skipped: number }>> {
    const s = state as any;
    const projects = new Map<string, string>();
    for (const p of (s.projects as any[]) || []) if (p?.id && p?.customerId) projects.set(String(p.id), String(p.customerId));
    const customers = new Set<string>(((s.customers as any[]) || []).map((c) => String(c.id)));
    const projectTenant = (pid: string) => projects.get(pid);

    await client.query('SET CONSTRAINTS ALL DEFERRED');
    await client.query("SELECT set_config('app.tenant_ids', $1, true)", [[...customers].join(',')]);
    const report: Record<string, { written: number; unchanged: number; skipped: number }> = {};
    for (const def of TABLES) {
      const rows: any[] = Array.isArray(s[def.collection]) ? s[def.collection] : [];
      const rep = { written: 0, unchanged: 0, skipped: 0 };
      const hasTenant = def.tenant.kind !== 'global';
      const hasProject = def.tenant.kind === 'viaProject' || def.tenant.kind === 'customerField';
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const key = def.keyOf(row);
        let placement: { tenantId: string | null; projectId: string | null };
        try {
          if (!key) throw new TenantResolutionError('record without a key');
          placement = rowPlacement(def, row, projectTenant);
          if (placement.tenantId && !customers.has(placement.tenantId)) {
            throw new TenantResolutionError(`customer ${placement.tenantId} does not exist`);
          }
        } catch (err) {
          rep.skipped++;
          opts.log?.(`[import] skip ${def.table} ${key || '(no id)'}: ${(err as Error).message}`);
          continue;
        }
        const cols = [def.keyColumn, 'doc', 'ord'];
        const vals: unknown[] = [key, JSON.stringify(row), i];
        if (hasTenant) {
          cols.push('tenant_id');
          vals.push(placement.tenantId);
        }
        if (hasProject) {
          cols.push('project_id');
          vals.push(placement.projectId);
        }
        const ph = vals.map((_, j) => `$${j + 1}`).join(', ');
        const conflict = opts.upsert && !def.appendOnly
          ? `ON CONFLICT (${def.keyColumn}) DO UPDATE SET ${cols
              .filter((c) => c !== def.keyColumn)
              .map((c) => `${c} = EXCLUDED.${c}`)
              .join(', ')}, version = ${def.table}.version + 1, updated_at = now()
             WHERE ${def.table}.doc IS DISTINCT FROM EXCLUDED.doc`
          : 'ON CONFLICT DO NOTHING';
        const r = await client.query(`INSERT INTO ${def.table} (${cols.join(', ')}) VALUES (${ph}) ${conflict}`, vals);
        if (r.rowCount) rep.written++;
        else rep.unchanged++;
      }
      report[def.table] = rep;
    }
    return report;
  }
}

export function translatePgError(err: unknown): Error {
  if (err instanceof StorageConflictError || err instanceof StorageForbiddenError) return err;
  if (err instanceof TenantResolutionError) return new StorageForbiddenError(`Not allowed: ${err.message}`);
  const code = (err as any)?.code as string | undefined;
  if (code === '42501') return new StorageForbiddenError('Not allowed to write this record (tenant isolation).');
  if (code === '23505') return new StorageConflictError('A record with the same unique value already exists.');
  if (code === '23503') return new StorageConflictError('The change refers to a record that does not exist.');
  return err instanceof Error ? err : new Error(String(err));
}
