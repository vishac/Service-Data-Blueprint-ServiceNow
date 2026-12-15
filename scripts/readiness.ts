/**
 * Environment readiness check: run it on any target (laptop, test VM, App Service SSH console)
 * before switching traffic to it. Reads settings from the environment, connects to the database
 * the way the app does and reports what is missing or risky. Prints no secret values.
 *
 *   node dist/readiness.cjs        (or: npm run readiness)
 * Exit code 1 if anything is an ERROR, else 0. WARN items are allowed but should be deliberate.
 */
import 'dotenv/config';
import { resolveStorageBackend, shouldMigrateOnStart, shouldSeedDemoData, dbSchema } from '../src/server/db/config.ts';
import { createPool } from '../src/server/db/pgStore.ts';
import { latestMigrationVersion } from '../src/server/db/migrate.ts';
import { TENANT_TABLES } from '../src/server/db/tables.ts';

type Level = 'OK' | 'WARN' | 'ERROR' | 'INFO';
const rows: { level: Level; check: string; detail: string }[] = [];
const add = (level: Level, check: string, detail: string) => rows.push({ level, check, detail });
const set = (k: string) => Boolean((process.env[k] || '').trim());
const isProd = process.env.NODE_ENV === 'production';

async function checkDatabase() {
  const pool = createPool();
  try {
    const c = await pool.connect();
    try {
      const who = (
        await c.query(`SELECT current_user AS cur, session_user AS sess, r.rolsuper AS sup, r.rolbypassrls AS bypass,
                              current_schema() AS schema, version() AS ver
                         FROM pg_roles r WHERE r.rolname = session_user`)
      ).rows[0];
      add('OK', 'database connection', `connected as ${who.sess} (running as ${who.cur}), schema ${who.schema}`);
      add('INFO', 'database server', String(who.ver).split(' on ')[0]);
      if (who.sup || who.bypass) add('ERROR', 'app login privileges', `${who.sess} is superuser or BYPASSRLS: tenant isolation would not apply`);
      else add('OK', 'app login privileges', 'not superuser, no BYPASSRLS');
      if (who.cur !== (process.env.PG_APP_ROLE?.trim() || 'ci_compass_app')) {
        add('ERROR', 'app role', `queries run as ${who.cur}, expected ci_compass_app (grant it to the login)`);
      }

      let ssl: { ssl?: boolean; version?: string } | undefined;
      try {
        ssl = (await c.query('SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()')).rows[0];
      } catch {
        ssl = undefined;
      }
      const host = process.env.PGHOST || (process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : '');
      const local = !host || host === 'localhost' || host === '127.0.0.1';
      if (ssl?.ssl) add('OK', 'database TLS', `${ssl.version}`);
      else add(local ? 'INFO' : 'ERROR', 'database TLS', 'connection is not encrypted');

      let schema: string | null = null;
      try {
        schema = (await c.query('SELECT max(version) AS v FROM schema_migrations')).rows[0]?.v ?? null;
      } catch {
        /* no table */
      }
      const expected = latestMigrationVersion();
      if (!schema) add('ERROR', 'schema', 'not migrated: run db-migrate as the admin login');
      else if (expected && schema < expected) add('ERROR', 'schema', `at ${schema}, this build needs ${expected}: run db-migrate`);
      else if (expected && schema > expected) add('WARN', 'schema', `at ${schema}, newer than this build (${expected}): older code on a newer schema`);
      else add('OK', 'schema', `at ${schema}`);

      if (schema) {
        const rls = (
          await c.query(
            `SELECT c.relname FROM pg_class c WHERE c.relnamespace = current_schema()::regnamespace
               AND c.relname = ANY($1) AND NOT c.relrowsecurity`,
            [TENANT_TABLES.map((t) => t.table)],
          )
        ).rows.map((r) => r.relname);
        if (rls.length) add('ERROR', 'row-level security', `off on: ${rls.join(', ')}`);
        else add('OK', 'row-level security', `on for all ${TENANT_TABLES.length} customer tables`);
        await c.query('BEGIN');
        const leak = (await c.query('SELECT count(*)::int AS n FROM customers')).rows[0].n;
        await c.query('ROLLBACK');
        if (leak > 0) add('ERROR', 'fail-closed check', `${leak} customer rows visible without a tenant scope`);
        else add('OK', 'fail-closed check', 'no customer rows visible without a tenant scope');
        const users = (await c.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
        add(users ? 'INFO' : 'WARN', 'data', `${users} users${users ? '' : ': empty database (seed, import, or wait for sign-in provisioning)'}`);
      }
    } finally {
      c.release();
    }
  } catch (err) {
    add('ERROR', 'database connection', (err as Error).message);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function main() {
  add('INFO', 'NODE_ENV', process.env.NODE_ENV || '(unset: development behaviour)');

  let backend: string | null = null;
  try {
    backend = resolveStorageBackend();
    add(backend === 'postgres' ? 'OK' : isProd ? 'WARN' : 'INFO', 'storage backend', backend === 'postgres'
      ? `postgres, schema ${dbSchema()}`
      : `pglite (embedded PostgreSQL 16), schema ${dbSchema()}`);
  } catch (err) {
    add('ERROR', 'storage backend', (err as Error).message);
  }
  if (backend === 'postgres' || backend === 'pglite') {
    await checkDatabase();
    if (isProd && shouldMigrateOnStart()) add('WARN', 'DB_MIGRATE_ON_START', 'on: the app login needs DDL rights. Recommended off; migrate as the admin');
    if (isProd && shouldSeedDemoData()) add('WARN', 'SEED_DEMO_DATA', 'on: an empty database gets the fictional demo records');
    add('INFO', 'database auth', (process.env.PG_AUTH || 'password').trim() === 'entra' ? 'Entra token (managed identity)' : backend === 'pglite' ? 'embedded local role' : 'password');
  }

  // Sessions are signed with SESSION_SECRET. Without it each process makes a random key: every
  // restart signs everyone out and two instances reject each other's sessions.
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (!secret) add(isProd ? 'ERROR' : 'WARN', 'SESSION_SECRET', 'unset: sessions die on every restart and do not work across instances');
  else if (secret.length < 32) add('WARN', 'SESSION_SECRET', 'shorter than 32 characters');
  else add('OK', 'SESSION_SECRET', 'set');

  // Same rule as isDemoLoginEnabled() in src/server/enterpriseRoutes.ts (kept inline so this
  // check does not load the server): never in production, on by default in development/test/staging.
  const demo = (process.env.DEMO_LOGIN || '').trim().toLowerCase();
  const rawAppEnv = (process.env.APP_ENV || '').trim().toLowerCase();
  const appEnv = !rawAppEnv
    ? ((process.env.WEBSITE_SITE_NAME || '').trim() ? 'production' : 'development')
    : ['development', 'test', 'staging', 'production'].includes(rawAppEnv) ? rawAppEnv : 'production';
  const demoOn = appEnv !== 'production' && (
    demo === 'true' || demo === '1' ||
    (!demo && (rawAppEnv !== '' || (process.env.NODE_ENV || '').trim().toLowerCase() !== 'production')));
  add('INFO', 'APP_ENV', appEnv + (rawAppEnv ? '' : ' (APP_ENV unset)'));
  add(demoOn ? 'WARN' : 'INFO', 'DEMO_LOGIN', demoOn
    ? `on (APP_ENV=${appEnv}): anyone who can reach the app can sign in as a demo user. Test environments only, never with real data; DEMO_LOGIN=false or APP_ENV=production turns it off`
    : 'off');
  add('INFO', 'Entra ID sign-in', set('AZURE_AD_CLIENT_ID') && set('AZURE_AD_TENANT_ID') ? 'configured' : 'not configured');
  add('INFO', 'ServiceNow', set('SERVICENOW_INSTANCE_URL') ? 'instance URL set (auto-connects on start)' : 'not configured');

  // Kept in process memory, not in the database. Fine on one instance; with more than one,
  // a sign-in can start on one instance and finish on another and fail.
  add('WARN', 'in-memory state', 'MFA challenges, token revocations, the ServiceNow connection and the CMDB snapshot live in memory: run ONE instance (or sticky sessions) until they move to a shared store');

  const width = Math.max(...rows.map((r) => r.check.length));
  for (const r of rows) console.log(`${r.level.padEnd(5)}  ${r.check.padEnd(width)}  ${r.detail}`);
  const errors = rows.filter((r) => r.level === 'ERROR').length;
  console.log(errors ? `\n${errors} error(s): not ready.` : '\nNo errors.');
  process.exit(errors ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
