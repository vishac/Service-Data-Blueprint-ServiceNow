/**
 * Import the old JSON file store (data/enterprise_platform.db.json) into PostgreSQL.
 *
 *   npm run db:import -- [path/to/enterprise_platform.db.json] [--dry-run]
 *
 * Repeatable: rows are matched by id. A new id is inserted, a changed record is updated, an
 * identical one is left alone, so running it twice changes nothing the second time. Rows that
 * exist only in the database are kept (nothing is deleted). Audit entries are only ever added.
 * Records that cannot be placed in a tenant (e.g. a story whose project is missing) are skipped
 * and listed. Everything runs in one transaction: on any error nothing is written.
 *
 * Connects with DB_MIGRATION_URL (else DATABASE_URL / PG*) and runs as ci_compass_owner when the
 * login may, so it is not limited by the app's row-level security.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import type { RelationalDatabaseState } from '../src/server/database.ts';
import { PgStore, createPool } from '../src/server/db/pgStore.ts';

function readJsonStoreFile(file: string): { state: RelationalDatabaseState; renamed: boolean } | null {
  try {
    if (!fs.existsSync(file)) return null;
    const rawOnDisk = fs.readFileSync(file, 'utf8');
    const raw = rawOnDisk.replace(/vanguard-retail\.example/g, 'northwind-retail.example').replace(/Vanguard/g, 'Northwind');
    const parsed = JSON.parse(raw) as RelationalDatabaseState;
    if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.projects)) {
      return { state: parsed, renamed: raw !== rawOnDisk };
    }
  } catch (err) {
    console.error('[import] Failed to read legacy JSON file:', (err as Error).message);
  }
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = path.resolve(args.find((a) => !a.startsWith('--')) || 'data/enterprise_platform.db.json');
  const parsed = readJsonStoreFile(file);
  if (!parsed) throw new Error(`Not a JSON store file (or missing): ${file}`);

  const pool = createPool((process.env.DB_MIGRATION_URL || '').trim() || undefined, { appRole: null });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL ROLE ci_compass_owner');
    } catch {
      await client.query('ROLLBACK');
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ci_compass_app');
      console.log('[import] login is not a member of ci_compass_owner; importing under row-level security.');
    }
    const report = await PgStore.insertAll(client, parsed.state, { upsert: true, log: (m) => console.log(m) });
    if (dryRun) {
      await client.query('ROLLBACK');
    } else {
      await client.query('COMMIT');
    }
    console.log(`${dryRun ? 'DRY RUN (rolled back)' : 'Imported'} from ${file}${parsed.renamed ? ' (Vanguard renamed to Northwind)' : ''}`);
    console.table(report);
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
