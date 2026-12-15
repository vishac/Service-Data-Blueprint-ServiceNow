/**
 * Embedded PostgreSQL (PGlite) Pool adapter implementing the node-postgres pg.Pool surface
 * used by PgStore, migrate.ts and readiness.ts.
 *
 * All queries on a given pgdata directory share one serialized PGlite instance guarded by an
 * async FIFO mutex so concurrent HTTP requests, migrations and background workers never interleave
 * transactions or queries. Startup search_path and role settings are enforced whenever a client
 * is checked out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface PglitePoolOptions {
  dataDir: string;
  schema: string;
  appRole: string | null;
}

interface SharedDb {
  db: PGlite;
  refCount: number;
  chain: Promise<void>;
}

const SHARED_INSTANCES = new Map<string, SharedDb>();

function ensureDir(dir: string) {
  if (dir === ':memory:' || dir.startsWith('memory://')) return;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function getShared(dataDir: string): SharedDb {
  const key = path.resolve(dataDir);
  let entry = SHARED_INSTANCES.get(key);
  if (!entry) {
    ensureDir(key);
    entry = {
      db: new PGlite(key),
      refCount: 0,
      chain: Promise.resolve(),
    };
    SHARED_INSTANCES.set(key, entry);
  }
  entry.refCount += 1;
  return entry;
}

function isMultiStatementSql(sql: string, values?: unknown[]): boolean {
  if (values && values.length > 0) return false;
  const trimmed = sql.trim();
  if (!trimmed) return false;
  // Migrations contain DO $$ blocks, multiple DDL statements or role switches
  if (/^\s*(DO\s+\$\$|SET\s+ROLE\s+|CREATE\s+FUNCTION|BEGIN\s*;)/im.test(trimmed)) return true;
  const semicolons = (trimmed.match(/;/g) || []).length;
  return semicolons > 1;
}

function wrapQueryResult(res: { rows?: any[]; affectedRows?: number }): pg.QueryResult {
  const rows = Array.isArray(res?.rows) ? res.rows : [];
  const rowCount = typeof res?.affectedRows === 'number' && res.affectedRows > 0 ? res.affectedRows : rows.length;
  return {
    rows,
    rowCount,
    command: '',
    oid: 0,
    fields: [],
  };
}

export function createPglitePool(opts: PglitePoolOptions): pg.Pool {
  const shared = getShared(opts.dataDir);
  let ended = false;

  const withLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = shared.chain;
    let releaseLock!: () => void;
    shared.chain = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      releaseLock();
    }
  };

  const applySessionSettings = async () => {
    await shared.db.waitReady;
    // Always reset role before changing search_path or role
    await shared.db.exec('RESET ROLE;');
    await shared.db.exec(`SET search_path TO ${pg.escapeIdentifier(opts.schema)}, public;`);
    if (opts.appRole) {
      await shared.db.exec(`SET ROLE ${pg.escapeIdentifier(opts.appRole)};`);
    }
  };

  const runStatement = async (textOrConfig: string | pg.QueryConfig, values?: unknown[]): Promise<pg.QueryResult> => {
    const sql = typeof textOrConfig === 'string' ? textOrConfig : textOrConfig.text;
    const params = typeof textOrConfig === 'string' ? values : textOrConfig.values;

    if (isMultiStatementSql(sql, params)) {
      const results = await shared.db.exec(sql);
      const last = results[results.length - 1];
      return wrapQueryResult(last || { rows: [], affectedRows: 0 });
    }

    const res = await shared.db.query(sql, params);
    return wrapQueryResult(res);
  };

  const poolLike = {
    async connect(): Promise<pg.PoolClient> {
      if (ended) throw new Error('Cannot check out client from ended pool');
      // Acquire exclusive access to the serialized PGlite connection until client.release() is called
      const prev = shared.chain;
      let releaseCheckout!: () => void;
      shared.chain = new Promise<void>((resolve) => {
        releaseCheckout = resolve;
      });
      await prev;

      let released = false;
      try {
        await applySessionSettings();
      } catch (err) {
        released = true;
        releaseCheckout();
        throw err;
      }

      const clientLike: Partial<pg.PoolClient> = {
        async query(textOrConfig: any, values?: any): Promise<any> {
          return runStatement(textOrConfig, values);
        },
        release(_err?: Error | boolean) {
          if (released) return;
          released = true;
          // Clean up session state without blocking other callers indefinitely
          shared.db
            .exec('RESET ROLE; RESET search_path;')
            .catch(() => undefined)
            .finally(() => releaseCheckout());
        },
      };
      return clientLike as pg.PoolClient;
    },

    async query(textOrConfig: any, values?: any): Promise<any> {
      if (ended) throw new Error('Cannot query an ended pool');
      return withLock(async () => {
        await applySessionSettings();
        try {
          return await runStatement(textOrConfig, values);
        } finally {
          await shared.db.exec('RESET ROLE; RESET search_path;').catch(() => undefined);
        }
      });
    },

    on(_event: string, _listener: (...args: any[]) => void) {
      return poolLike;
    },

    async end(): Promise<void> {
      if (ended) return;
      ended = true;
      await withLock(async () => {
        shared.refCount -= 1;
        if (shared.refCount <= 0) {
          SHARED_INSTANCES.delete(path.resolve(opts.dataDir));
          await shared.db.close().catch(() => undefined);
        }
      });
    },
  };

  (poolLike as any).__target = `pglite://${path.resolve(opts.dataDir)}/${opts.schema}`;
  (poolLike as any).__isPglite = true;
  return poolLike as unknown as pg.Pool;
}
