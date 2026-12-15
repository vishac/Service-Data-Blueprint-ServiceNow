/**
 * PostgreSQL connection settings. Nothing secret lives in code: every value comes from the
 * environment. On Azure App Service the environment is fed by App Settings and a secret App
 * Setting can be a Key Vault reference (@Microsoft.KeyVault(SecretUri=...)), resolved by the
 * platform with the app's managed identity. With PG_AUTH=entra there is no password at all: the
 * app asks Microsoft Entra ID for a short-lived token with its managed identity.
 *
 * Variables:
 *   STORAGE_BACKEND       postgres | json. Default: postgres when DATABASE_URL or PGHOST is set,
 *                         otherwise json. Production refuses json unless set explicitly.
 *   DATABASE_URL          postgres://<user>:<password>@<host>:5432/<db>?sslmode=require
 *   PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE   used when DATABASE_URL is not set
 *   PG_AUTH               password (default) | entra
 *   PG_ENTRA_CLIENT_ID    client id of a user-assigned managed identity (optional)
 *   PG_SCHEMA             schema for all tables, default public (several environments can share
 *                         one server, each in its own schema)
 *   PG_SSL_CA_FILE        path to a CA bundle (PEM) for servers whose certificate is not signed
 *                         by a public CA (also read from PGSSLROOTCERT). PG_SSL_CA = the PEM inline.
 *   PG_POOL_MAX           pool size, default 10
 *   PG_CONNECT_TIMEOUT_MS default 10000; PG_IDLE_TIMEOUT_MS default 30000
 *   PG_STATEMENT_TIMEOUT_MS  server-side limit per statement, default 30000 (0 = none)
 *   DB_MIGRATE_ON_START   true = apply pending migrations at startup (default true)
 *   DB_MIGRATION_URL      optional separate login for migrations (DDL); default = runtime login
 *   SEED_DEMO_DATA        true/false: seed the fictional demo records into an empty database.
 *                         Default: true outside production, false in production.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { PoolConfig } from 'pg';

export type StorageBackend = 'postgres' | 'pglite';

const ENTRA_PG_SCOPE = 'https://ossrdbms-aad.database.windows.net/.default';

function flag(name: string): boolean | undefined {
  const v = (process.env[name] || '').trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return undefined;
}

export function pgliteDataDir(): string {
  const base = path.resolve((process.env.DATA_DIR || '').trim() || path.join(process.cwd(), 'data'));
  return path.join(base, 'pgdata');
}

export function hasPostgresSettings(): boolean {
  return Boolean((process.env.DATABASE_URL || '').trim() || (process.env.PGHOST || '').trim());
}

export function resolveStorageBackend(): StorageBackend {
  const explicit = (process.env.STORAGE_BACKEND || '').trim().toLowerCase();
  const isProd = process.env.NODE_ENV === 'production';
  if (explicit === 'postgres') {
    if (!hasPostgresSettings()) {
      throw new Error('STORAGE_BACKEND=postgres but neither DATABASE_URL nor PGHOST is set.');
    }
    return 'postgres';
  }
  if (explicit === 'json') {
    throw new Error(
      'JSON runtime storage has been removed. Configure Azure PostgreSQL (DATABASE_URL/PGHOST) or local embedded PostgreSQL (STORAGE_BACKEND=pglite).',
    );
  }
  if (explicit === 'pglite') {
    if (isProd && flag('ALLOW_EMBEDDED_PG') !== true) {
      console.warn(
        '[storage] STORAGE_BACKEND=pglite in production: embedded PostgreSQL 16 data lives in ./data/pgdata on local disk. Configure DATABASE_URL for Azure Database for PostgreSQL before multi-instance scale-out.',
      );
    }
    return 'pglite';
  }
  if (explicit) throw new Error(`STORAGE_BACKEND must be "postgres" or "pglite", got "${explicit}".`);
  if (hasPostgresSettings()) return 'postgres';
  if (flag('ALLOW_EMBEDDED_PG') === true) return 'pglite';
  if (isProd) {
    throw new Error(
      'No database configured. Set DATABASE_URL (or PGHOST/PGDATABASE/PGUSER) for Azure PostgreSQL or set STORAGE_BACKEND=pglite for local embedded PostgreSQL.',
    );
  }
  return 'pglite';
}

export function shouldMigrateOnStart(): boolean {
  return flag('DB_MIGRATE_ON_START') ?? true;
}

export function shouldSeedDemoData(): boolean {
  return flag('SEED_DEMO_DATA') ?? process.env.NODE_ENV !== 'production';
}

/** Schema for every table (PG_SCHEMA, default public). */
export function dbSchema(): string {
  const v = (process.env.PG_SCHEMA || '').trim() || 'public';
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(v)) throw new Error(`PG_SCHEMA "${v}" must be a lower-case identifier`);
  return v;
}

function intEnv(name: string, dflt: number): number {
  const raw = (process.env[name] || '').trim();
  if (!raw) return dflt;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, got "${raw}"`);
  return n;
}

function customCa(): string | undefined {
  const inline = (process.env.PG_SSL_CA || '').trim();
  if (inline) return inline.replace(/\\n/g, '\n');
  const file = (process.env.PG_SSL_CA_FILE || process.env.PGSSLROOTCERT || '').trim();
  if (file && file !== 'system') return fs.readFileSync(file, 'utf8');
  return undefined;
}

function sslFor(mode: string | undefined, host: string | undefined): PoolConfig['ssl'] {
  const m = (mode || '').toLowerCase();
  if (m === 'disable') return false;
  const ca = customCa();
  if (m === 'require') return { rejectUnauthorized: false }; // encrypted, certificate not checked
  if (m === 'verify-ca' || m === 'verify-full') return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
  // Default: TLS with certificate checks for anything that is not local.
  const local = !host || host === 'localhost' || host === '127.0.0.1' || host.startsWith('/');
  return local ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}

async function entraPassword(): Promise<string> {
  // Loaded lazily so local and test runs do not need Azure libraries initialised.
  const { DefaultAzureCredential, ManagedIdentityCredential } = await import('@azure/identity');
  const clientId = (process.env.PG_ENTRA_CLIENT_ID || '').trim();
  const cred = clientId ? new ManagedIdentityCredential({ clientId }) : new DefaultAzureCredential();
  const token = await cred.getToken(ENTRA_PG_SCOPE);
  if (!token?.token) throw new Error('Could not get a Microsoft Entra token for PostgreSQL.');
  return token.token;
}

/** Pool settings for a connection string (or the PG* variables when url is empty). */
export function buildPoolConfig(url?: string): PoolConfig {
  const cfg: PoolConfig = {
    max: intEnv('PG_POOL_MAX', 10),
    idleTimeoutMillis: intEnv('PG_IDLE_TIMEOUT_MS', 30_000),
    connectionTimeoutMillis: intEnv('PG_CONNECT_TIMEOUT_MS', 10_000),
    statement_timeout: intEnv('PG_STATEMENT_TIMEOUT_MS', 30_000) || undefined,
    application_name: 'ci-compass',
  };
  const connStr = (url ?? process.env.DATABASE_URL ?? '').trim();
  let host: string | undefined;
  let sslmode: string | undefined;
  if (connStr) {
    const u = new URL(connStr);
    host = u.hostname;
    sslmode = u.searchParams.get('sslmode') || undefined;
    // Strip sslmode: node-postgres would override our ssl object with its own reading of it.
    u.searchParams.delete('sslmode');
    cfg.connectionString = u.toString();
  } else {
    host = process.env.PGHOST;
    sslmode = process.env.PGSSLMODE;
    cfg.host = host;
    cfg.port = Number(process.env.PGPORT || 5432);
    cfg.database = process.env.PGDATABASE;
    cfg.user = process.env.PGUSER;
    if (process.env.PGPASSWORD) cfg.password = process.env.PGPASSWORD;
  }
  cfg.ssl = sslFor(sslmode, host);
  // Entra token as the password, unless this connection string carries its own password
  // (e.g. an operator running migrations as the server admin).
  const hasOwnPassword = connStr ? Boolean(new URL(connStr).password) : Boolean(process.env.PGPASSWORD);
  if ((process.env.PG_AUTH || '').trim().toLowerCase() === 'entra' && !hasOwnPassword) {
    cfg.password = entraPassword; // called for each new connection; tokens last about an hour
    if (!cfg.ssl) cfg.ssl = { rejectUnauthorized: true };
  }
  return cfg;
}

/** Connection description safe to log or show on the health endpoint (no secrets). */
export function describeTarget(cfg: PoolConfig): string {
  if (cfg.connectionString) {
    const u = new URL(cfg.connectionString);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  }
  return `${cfg.host}:${cfg.port}/${cfg.database}`;
}
