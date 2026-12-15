/**
 * Database migrations. Connects with DB_MIGRATION_URL, else DATABASE_URL / PG*; uses PG_SCHEMA.
 *
 *   db-migrate                     apply every pending migration
 *   db-migrate --to 002_x          apply up to and including 002_x
 *   db-migrate --status            list applied / pending, change nothing
 *   db-migrate --down --yes        revert the newest applied migration (runs its .down.sql)
 *   db-migrate --down 001_init --yes   revert everything newer than 001_init
 *   db-migrate --down 0 --yes      revert all (DROPS ALL APP TABLES AND DATA)
 *
 * Built to dist/db-migrate.cjs (run with node), or `npm run db:migrate -- <args>` from source.
 * Take a backup before --down: see docs/RUNBOOK.md, section 8.
 */
import 'dotenv/config';
import { createPool } from '../src/server/db/pgStore.ts';
import { appliedVersions, listMigrations, rollbackMigrations, runMigrations } from '../src/server/db/migrate.ts';
import { dbSchema } from '../src/server/db/config.ts';

function argAfter(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v && !v.startsWith('--') ? v : undefined;
}

async function main() {
  const pool = createPool((process.env.DB_MIGRATION_URL || '').trim() || undefined, { appRole: null });
  try {
    if (process.argv.includes('--status')) {
      const applied = await appliedVersions(pool);
      console.log(`Schema: ${dbSchema()}`);
      for (const m of listMigrations()) {
        const sum = applied.get(m.version);
        const state = !sum ? 'PENDING ' : sum === m.checksum ? 'applied ' : 'CHANGED!';
        console.log(`${state} ${m.file}${m.downSql ? '' : '   (no .down.sql)'}`);
      }
      for (const v of applied.keys()) {
        if (!listMigrations().some((m) => m.version === v)) console.log(`UNKNOWN  ${v}  (applied, not in this build: the database is newer)`);
      }
      return;
    }
    if (process.argv.includes('--down')) {
      if (!process.argv.includes('--yes')) {
        throw new Error('Reverting migrations can drop tables and data. Take a backup, then add --yes.');
      }
      const r = await rollbackMigrations(pool, argAfter('--down'));
      console.log(r.reverted.length ? `Reverted: ${r.reverted.join(', ')}` : 'Nothing to revert.', `Schema now: ${r.current ?? '(none)'}`);
      return;
    }
    const r = await runMigrations(pool, undefined, argAfter('--to'));
    console.log(r.applied.length ? `Applied: ${r.applied.join(', ')}` : 'Nothing to apply.', `Schema: ${r.current}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
