import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

let cachedSealKey: Buffer | null = null;

function resolveDataDir(): string {
  return path.resolve((process.env.DATA_DIR || '').trim() || path.join(process.cwd(), 'data'));
}

function isProductionRuntime(): boolean {
  return String(process.env.NODE_ENV || '').toLowerCase() === 'production';
}

function loadOrCreateSealKeyFile(filePath: string): Buffer {
  try {
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, 'utf8').trim();
      if (existing.length >= 32) {
        return crypto.createHash('sha256').update(existing).digest();
      }
    }
  } catch {
    // Fall through to regenerate a secure local development key file.
  }
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(filePath, `${generated}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore chmod failures on filesystems without POSIX mode support.
  }
  return crypto.createHash('sha256').update(generated).digest();
}

export function getServerRootKey(): Buffer {
  const envKey = String(process.env.CREDENTIAL_SEAL_KEY || '').trim();
  const sessionKey = String(process.env.SESSION_SECRET || '').trim();
  const chosen = envKey || sessionKey;
  if (chosen) {
    return crypto.createHash('sha256').update(chosen).digest();
  }
  if (isProductionRuntime()) {
    throw new Error(
      'CREDENTIAL_SEAL_KEY or SESSION_SECRET must be configured in production before sealing secrets or tokenizing PII.'
    );
  }
  if (cachedSealKey) {
    return cachedSealKey;
  }
  const sealFilePath = path.join(resolveDataDir(), '.seal.key');
  cachedSealKey = loadOrCreateSealKeyFile(sealFilePath);
  return cachedSealKey;
}

export function deriveTenantVaultKey(customerId = 'global-default'): Buffer {
  const root = getServerRootKey();
  const scope = String(customerId || 'global-default').trim() || 'global-default';
  const raw = crypto.hkdfSync(
    'sha256',
    root,
    Buffer.from(`sn-instance-vault-v2:${scope}`, 'utf8'),
    Buffer.from('ci-compass-vault-v2', 'utf8'),
    32
  );
  return Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
}

export function resetCachedSealKeyForTests(): void {
  cachedSealKey = null;
}
