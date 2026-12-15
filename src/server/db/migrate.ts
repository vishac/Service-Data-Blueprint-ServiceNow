/**
 * Versioned SQL migrations from db/migrations:
 *   NNN_name.sql        the change (applied in name order, each in its own transaction)
 *   NNN_name.down.sql   its reversal (used only by an explicit rollback)
 * Applied versions are recorded in schema_migrations with a checksum. A session advisory lock
 * makes concurrent starts (several app instances) wait for each other instead of racing.
 * An applied file whose content changed is an error: add a new migration instead.
 *
 * Everything lives in one schema: PG_SCHEMA (default public). The runner creates it if needed
 * and sets search_path, so the SQL files never name a schema.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { dbSchema } from './config.ts';

const LOCK_KEY = 727_001; // arbitrary, constant for this app

export function findMigrationsDir(): string {
  const candidates = [
    process.env.DB_MIGRATIONS_DIR,
    path.resolve(process.cwd(), 'db', 'migrations'),
    typeof __dirname !== 'undefined' ? path.resolve(__dirname, '..', 'db', 'migrations') : undefined,
  ].filter(Boolean) as string[];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error(`db/migrations not found (looked in: ${candidates.join(', ')})`);
}

export interface MigrationFile {
  version: string;
  file: string;
  sql: string;
  checksum: string;
  downSql: string | null;
}

export function listMigrations(dir = findMigrationsDir()): MigrationFile[] {
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{3,}_[\w-]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      const downFile = path.join(dir, file.replace(/\.sql$/, '.down.sql'));
      return {
        version: file.replace(/\.sql$/, ''),
        file,
        sql,
        checksum: crypto.createHash('sha256').update(sql).digest('hex'),
        downSql: fs.existsSync(downFile) ? fs.readFileSync(downFile, 'utf8') : null,
      };
    });
}

/** Newest migration this build ships, or null if the folder cannot be found. */
export function latestMigrationVersion(): string | null {
  try {
    const all = listMigrations();
    return all.length ? all[all.length - 1].version : null;
  } catch {
    return null;
  }
}

async function prepare(client: pg.PoolClient) {
  const schema = dbSchema();
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${pg.escapeIdentifier(schema)}`);
  await client.query(`SET search_path TO ${pg.escapeIdentifier(schema)}`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )`);
}

async function release(client: pg.PoolClient) {
  await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
  await client.query('RESET search_path').catch(() => undefined);
  client.release();
}

/** Applied versions with their checksums (empty if the table does not exist yet). */
export async function appliedVersions(pool: pg.Pool): Promise<Map<string, string>> {
  const client = await pool.connect();
  try {
    await client.query(`SET search_path TO ${pg.escapeIdentifier(dbSchema())}`);
    const r = await client.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    return new Map(r.rows.map((x) => [x.version, x.checksum]));
  } catch {
    return new Map();
  } finally {
    await client.query('RESET search_path').catch(() => undefined);
    client.release();
  }
}

/** Apply pending migrations, optionally only up to (and including) `target`. */
export async function runMigrations(
  pool: pg.Pool,
  log: (msg: string) => void = (m) => console.log(m),
  target?: string,
): Promise<{ applied: string[]; current: string | null }> {
  const migrations = listMigrations();
  if (target && !migrations.some((m) => m.version === target)) throw new Error(`No migration named ${target}`);
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await prepare(client);
    const done = new Map<string, string>(
      (await client.query('SELECT version, checksum FROM schema_migrations')).rows.map((r) => [r.version, r.checksum]),
    );
    for (const m of migrations) {
      if (target && m.version > target) break;
      const prior = done.get(m.version);
      if (prior) {
        if (prior !== m.checksum) {
          throw new Error(`Migration ${m.file} was changed after it was applied. Add a new migration instead.`);
        }
        continue;
      }
      log(`[db] applying migration ${m.file}`);
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [m.version, m.checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Migration ${m.file} failed: ${(err as Error).message}`);
      }
      applied.push(m.version);
    }
    const cur = await client.query('SELECT max(version) AS v FROM schema_migrations');
    return { applied, current: cur.rows[0]?.v ?? null };
  } finally {
    await release(client);
  }
}

/**
 * Revert applied migrations, newest first. target undefined = only the newest one;
 * target '0' = all of them; otherwise everything newer than target.
 * Each step runs its .down.sql in a transaction. A version without a .down.sql in this build
 * stops the rollback before anything is reverted.
 */
export async function rollbackMigrations(
  pool: pg.Pool,
  target: string | undefined,
  log: (msg: string) => void = (m) => console.log(m),
): Promise<{ reverted: string[]; current: string | null }> {
  const files = new Map(listMigrations().map((m) => [m.version, m]));
  const client = await pool.connect();
  const reverted: string[] = [];
  try {
    await prepare(client);
    const applied = (await client.query('SELECT version FROM schema_migrations ORDER BY version DESC')).rows.map(
      (r) => r.version as string,
    );
    const toRevert = target === undefined ? applied.slice(0, 1) : applied.filter((v) => target === '0' || v > target);
    const missing = toRevert.filter((v) => !files.get(v)?.downSql);
    if (missing.length) throw new Error(`No .down.sql in this build for: ${missing.join(', ')}. Nothing was reverted.`);
    for (const version of toRevert) {
      log(`[db] reverting migration ${version}`);
      try {
        await client.query('BEGIN');
        await client.query(files.get(version)!.downSql!);
        await client.query('DELETE FROM schema_migrations WHERE version = $1', [version]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Reverting ${version} failed: ${(err as Error).message}`);
      }
      reverted.push(version);
    }
    const cur = await client.query('SELECT max(version) AS v FROM schema_migrations');
    return { reverted, current: cur.rows[0]?.v ?? null };
  } finally {
    await release(client);
  }
}
