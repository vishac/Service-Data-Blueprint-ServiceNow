/**
 * Export every application record (all tenants) from PostgreSQL to one JSON file, in the same
 * format db-import-json reads. Use it to move data to another PostgreSQL server or schema, to
 * seed a test environment, or as a portable, engine-independent copy next to pg_dump backups.
 *
 *   db-export-json [out.json]       default: ci-compass-export-<timestamp>.json
 *
 * Connects with DB_MIGRATION_URL (else DATABASE_URL / PG*) and reads as ci_compass_owner, so row-level
 * security does not hide any tenant. The file holds user records including 2FA secrets:
 * treat it like a database backup (encrypted storage, short retention, never in git).
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { createPool } from '../src/server/db/pgStore.ts';
import { TABLES, emptyState } from '../src/server/db/tables.ts';
import { appliedVersions } from '../src/server/db/migrate.ts';

async function main() {
  const out = path.resolve(
    process.argv.slice(2).find((a) => !a.startsWith('--')) ||
      `ci-compass-export-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  const pool = createPool((process.env.DB_MIGRATION_URL || '').trim() || undefined, { appRole: null });
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL ROLE ci_compass_owner');
    const state: any = emptyState();
    const counts: Record<string, number> = {};
    for (const def of TABLES) {
      const r = await client.query(`SELECT doc FROM ${def.table} ORDER BY ord, ${def.keyColumn}`);
      state[def.collection] = r.rows.map((x) => x.doc);
      counts[def.table] = r.rowCount ?? 0;
    }
    await client.query('COMMIT');
    const versions = [...(await appliedVersions(pool)).keys()];
    state.schemaVersion = versions[versions.length - 1] || state.schemaVersion;
    state.engine = 'postgresql';
    fs.writeFileSync(out, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    console.log(`Exported to ${out} (schema ${state.schemaVersion})`);
    console.table(counts);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
