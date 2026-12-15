/**
 * Throwaway PostgreSQL databases for tests. Needs TEST_PG_ADMIN_URL: a login that can create
 * databases and roles (the docker-compose admin, or the CI service's superuser). Without it,
 * PostgreSQL tests are skipped and the API tests use the JSON backend.
 *
 * Each test database gets the real migrations. The app connects as a login that is only a
 * member of ci_compass_app, exactly as in production, so row-level security is really applied.
 */
import pg from 'pg';
import crypto from 'node:crypto';

export const PG_ADMIN_URL = (process.env.TEST_PG_ADMIN_URL || '').trim();
export const hasTestPg = Boolean(PG_ADMIN_URL);

const APP_LOGIN = 'ci_compass_test_app';
const APP_PASSWORD = 'test-only-' + 'not-a-secret';

function withDb(url: string, db: string, user?: string, password?: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  if (user) u.username = user;
  if (password !== undefined) u.password = password;
  if (!u.searchParams.has('sslmode')) u.searchParams.set('sslmode', 'disable');
  return u.toString();
}

export interface TestDatabase {
  name: string;
  /** Runtime login (member of ci_compass_app only). */
  appUrl: string;
  /** Admin login, for migrations and assertions that need to see everything. */
  adminUrl: string;
  drop(): Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  if (!hasTestPg) throw new Error('TEST_PG_ADMIN_URL is not set');
  const name = `ci_compass_t_${crypto.randomBytes(5).toString('hex')}`;
  const admin = new pg.Client({ connectionString: PG_ADMIN_URL });
  await admin.connect();
  try {
    await admin.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_compass_app') THEN CREATE ROLE ci_compass_app NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_LOGIN}') THEN
          CREATE ROLE ${APP_LOGIN} LOGIN PASSWORD '${APP_PASSWORD}' IN ROLE ci_compass_app;
        END IF;
      END $$;`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const adminUrl = withDb(PG_ADMIN_URL, name);
  return {
    name,
    adminUrl,
    appUrl: withDb(PG_ADMIN_URL, name, APP_LOGIN, APP_PASSWORD),
    async drop() {
      const c = new pg.Client({ connectionString: PG_ADMIN_URL });
      await c.connect();
      try {
        await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await c.end();
      }
    },
  };
}

/** Env for booting dist/server.cjs against a test database. */
export function serverDbEnv(db: TestDatabase): Record<string, string> {
  return { DATABASE_URL: db.appUrl, DB_MIGRATION_URL: db.adminUrl, SEED_DEMO_DATA: 'true' };
}
