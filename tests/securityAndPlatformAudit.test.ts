import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigurationItem, CiRelationship, PdiIngestedTable } from '../src/types/csdm.ts';
import type { BundleTableDef } from '../src/data/cmdbCsdmBundles.ts';
import { resolveStorageBackend } from '../src/server/db/config.ts';
import { getServerRootKey, resetCachedSealKeyForTests } from '../src/server/vaultKey.ts';
import { sealInstanceCredentials, unsealInstanceCredentials } from '../src/server/multiInstance.ts';
import { validateServiceNowUrl } from '../src/server/snUrlGuard.ts';
import { sanitizeRawRecordForPii, tokenizeUserCorrelationId } from '../src/server/piiGuard.ts';
import { mapServiceNowCiRecord } from '../src/services/pdiMapper.ts';
import { fetchZeroCopyBlastRadius } from '../src/server/zeroCopyEngine.ts';
import { classifyDiscoveredTable, computeCompactFieldFillRates, discoverAndPersistSchemaRegistry } from '../src/server/schemaDiscovery.ts';
import { enforceRecommendedPolicies } from '../src/server/policyEnforcer.ts';
import { createServiceNowWriter } from '../src/server/serviceNowWriter.ts';
import { defaultWriteSettings, applyAssessmentMode } from '../src/server/serviceNowWriteSettings.ts';
import { computeBundleWaffleAndAnalysis } from '../src/services/waffleAnalysis.ts';
import { enterpriseDb } from '../src/server/database.ts';
import {
  PdiRuntimeStore,
  envSecretsUsableFor,
  isLegacyEnvSecretsEnabled,
} from '../src/server/pdiRuntime.ts';

function withEnv(overrides: Record<string, string | undefined>, fn: () => void) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('storage backend & fail-closed PostgreSQL configuration', () => {
  test('resolveStorageBackend rejects JSON storage and supports embedded PGlite when explicitly allowed', () => {
    withEnv({ STORAGE_BACKEND: 'json', NODE_ENV: 'development', DATABASE_URL: undefined, PGHOST: undefined }, () => {
      assert.throws(() => resolveStorageBackend(), /JSON runtime storage has been removed/i);
    });
    withEnv({ STORAGE_BACKEND: undefined, NODE_ENV: 'production', DATABASE_URL: undefined, PGHOST: undefined, ALLOW_EMBEDDED_PG: undefined }, () => {
      assert.throws(() => resolveStorageBackend(), /No database configured/i);
    });
    withEnv({ STORAGE_BACKEND: undefined, NODE_ENV: 'production', DATABASE_URL: undefined, PGHOST: undefined, ALLOW_EMBEDDED_PG: 'true' }, () => {
      assert.equal(resolveStorageBackend(), 'pglite');
    });
    withEnv({ STORAGE_BACKEND: 'pglite', NODE_ENV: 'development', DATABASE_URL: undefined, PGHOST: undefined }, () => {
      assert.equal(resolveStorageBackend(), 'pglite');
    });
  });

  test('vaultKey fails closed in production when neither CREDENTIAL_SEAL_KEY nor SESSION_SECRET is set', () => {
    resetCachedSealKeyForTests();
    withEnv({ NODE_ENV: 'production', CREDENTIAL_SEAL_KEY: undefined, SESSION_SECRET: undefined }, () => {
      assert.throws(() => getServerRootKey(), /CREDENTIAL_SEAL_KEY or SESSION_SECRET must be configured/i);
    });
    withEnv({ NODE_ENV: 'production', CREDENTIAL_SEAL_KEY: 'prod-vault-secret-value-at-least-32-chars', SESSION_SECRET: undefined }, () => {
      const key = getServerRootKey();
      assert.equal(key.length, 32);
    });
    resetCachedSealKeyForTests();
  });
});

describe('multi-tenant vault isolation & SSRF protections', () => {
  test('sealed ServiceNow credentials cannot be unsealed across different customer tenants', () => {
    withEnv({ NODE_ENV: 'test', CREDENTIAL_SEAL_KEY: 'unit-test-seal-key-value-32-bytes-ok' }, () => {
      const sealed = sealInstanceCredentials({ clientId: 'cid-a', clientSecret: 'sec-a' }, 'cust-alpha');
      assert.ok(sealed.startsWith('v2.'), 'uses versioned v2 envelope bound to customer tenant');
      assert.deepEqual(unsealInstanceCredentials(sealed, 'cust-alpha'), { clientId: 'cid-a', clientSecret: 'sec-a' });
      assert.equal(unsealInstanceCredentials(sealed, 'cust-beta'), null, 'tenant B cannot unseal tenant A credentials');

      // Legacy 3-part envelopes are refused for explicit customer IDs
      const parts = sealed.split('.');
      const legacyBlob = `${parts[1]}.${parts[2]}.${parts[3]}`;
      assert.equal(unsealInstanceCredentials(legacyBlob, 'cust-alpha'), null);
    });
  });

  test('validateServiceNowUrl blocks SSRF vectors and accepts valid ServiceNow HTTPS origins', () => {
    const blocked = [
      'http://dev12345.service-now.com',
      'https://127.0.0.1',
      'https://169.254.169.254/latest/meta-data',
      'https://[::ffff:7f00:1]',
      'https://user:pass@dev12345.service-now.com',
      'https://dev12345.service-now.com:8443',
      'https://evil.example.com',
      'https://localhost.localdomain',
    ];
    for (const url of blocked) {
      const res = validateServiceNowUrl(url);
      assert.equal(res.valid, false, `expected ${url} to be rejected`);
    }
    const ok = validateServiceNowUrl('https://dev98765.service-now.com/navpage.do');
    assert.equal(ok.valid, true);
    if (ok.valid) {
      assert.equal(ok.origin, 'https://dev98765.service-now.com');
      assert.equal(ok.host, 'dev98765.service-now.com');
    }
  });
});

describe('PII tokenization & zero-copy scrubbing', () => {
  test('tokenizeUserCorrelationId produces tenant-salted deterministic usr_<16hex> tokens', () => {
    withEnv({ NODE_ENV: 'test', CREDENTIAL_SEAL_KEY: 'unit-test-pii-hmac-secret-key-32-chars' }, () => {
      const t1 = tokenizeUserCorrelationId('alice.smith@example.com', 'cust-1');
      const t1Repeat = tokenizeUserCorrelationId('  ALICE.SMITH@EXAMPLE.COM ', 'cust-1');
      const t2 = tokenizeUserCorrelationId('alice.smith@example.com', 'cust-2');
      assert.match(t1, /^usr_[0-9a-f]{16}$/);
      assert.equal(t1, t1Repeat, 'normalized correlation token is deterministic within a tenant');
      assert.notEqual(t1, t2, 'same user hashes differently across customer tenants');
    });
  });

  test('sanitizeRawRecordForPii and mapServiceNowCiRecord remove emails, phone numbers and inline PII', () => {
    withEnv({ NODE_ENV: 'test', CREDENTIAL_SEAL_KEY: 'unit-test-pii-hmac-secret-key-32-chars' }, () => {
      const rawRecord = {
        sys_id: '0123456789abcdef0123456789abcdef',
        name: 'Payments Gateway Prod',
        sys_class_name: 'cmdb_ci_service_business',
        owned_by: { value: 'user-sys-42', display_value: 'john.doe@acme.com' },
        email: 'john.doe@acme.com',
        phone: '+1-415-555-0199',
        mobile_phone: '(415) 555-0144',
        short_description: 'Owner john.doe@acme.com reachable at +1-415-555-0199 or (415) 555-0144',
        operational_status: { value: '1', display_value: 'Operational' },
      };

      const cleanRaw = sanitizeRawRecordForPii(rawRecord, 'cust-1');
      assert.equal(cleanRaw.email, undefined);
      assert.equal(cleanRaw.phone, undefined);
      assert.equal(cleanRaw.mobile_phone, undefined);
      assert.match(String(cleanRaw.owned_by), /^usr_[0-9a-f]{16}$/);
      assert.ok(!String(cleanRaw.short_description).includes('john.doe@acme.com'));
      assert.ok(!String(cleanRaw.short_description).includes('555-0199'));
      assert.ok(!String(cleanRaw.short_description).includes('555-0144'));

      const mapped = mapServiceNowCiRecord(rawRecord, 'cmdb_ci_service_business', 'acme.service-now.com', {
        pseudonymizeUser: (raw) => tokenizeUserCorrelationId(raw, 'cust-1'),
      });
      assert.ok(mapped);
      assert.match(mapped!.owner, /^usr_[0-9a-f]{16}$/);
      const serialized = JSON.stringify(mapped);
      assert.ok(!serialized.includes('john.doe@acme.com'));
      assert.ok(!serialized.includes('555-0199'));
    });
  });

  test('fetchZeroCopyBlastRadius redacts inline PII and tokenizes root owner', async () => {
    await withEnvAsync({ NODE_ENV: 'test', CREDENTIAL_SEAL_KEY: 'unit-test-pii-hmac-secret-key-32-chars' }, async () => {
      const rootSysId = '0123456789abcdef0123456789abcdef';
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes(`/cmdb_ci/${rootSysId}`)) {
          return new Response(
            JSON.stringify({
              result: {
                sys_id: rootSysId,
                name: 'Ledger Service (contact admin@bank.test / +44 20 7946 0958)',
                sys_class_name: 'cmdb_ci_service_business',
                owned_by: { value: 'uid-99', display_value: 'admin@bank.test' },
                support_group: 'Payments SRE',
                busines_criticality: '1 - most critical',
                operational_status: 'Operational',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ result: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };

      const res = await fetchZeroCopyBlastRadius({
        baseUrl: 'https://acme.service-now.com',
        authHeader: 'Bearer test',
        ciIdOrSysId: rootSysId,
        customerId: 'cust-1',
        fetchImpl: mockFetch,
      });
      assert.match(res.owner || '', /^usr_[0-9a-f]{16}$/);
      assert.ok(!res.rootCiName.includes('admin@bank.test'));
      assert.ok(!res.rootCiName.includes('7946 0958'));
    });
  });
});

async function withEnvAsync(overrides: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('dynamic schema classification & waffle strength/weakness analytics', () => {
  test('classifyDiscoveredTable and computeCompactFieldFillRates handle CMDB, Foundation and Custom u_* tables', () => {
    assert.deepEqual(classifyDiscoveredTable('u_ai_control_register'), {
      category: 'custom',
      csdmLayer: 'custom',
      csdmDomain: 'Custom Extension',
      isCustomTable: true,
    });
    assert.equal(classifyDiscoveredTable('core_company').category, 'foundation');
    assert.equal(classifyDiscoveredTable('sys_user_group').category, 'foundation');
    assert.equal(classifyDiscoveredTable('cmdb_ci_server').category, 'cmdb');

    const { fieldFillRates, piiFieldsRedacted } = computeCompactFieldFillRates(
      [
        { name: 'app-1', owned_by: 'usr_aaaabbbbccccdddd', email: 'secret@corp.com', phone: '+1-555-0100' },
        { name: 'app-2', owned_by: '', email: 'secret2@corp.com', phone: '' },
      ],
      ['name', 'owned_by', 'email', 'phone'],
    );
    assert.deepEqual(piiFieldsRedacted.sort(), ['email', 'phone']);
    assert.equal(fieldFillRates.name, 100);
    assert.equal(fieldFillRates.owned_by, 50);
    assert.equal(fieldFillRates.email, undefined);
    assert.equal(fieldFillRates.phone, undefined);
  });

  test('computeBundleWaffleAndAnalysis guarantees exact 100 cells, separates Foundation rules and reports strengths & weaknesses', () => {
    const mkCi = (id: string, domain: ConfigurationItem['domain'], owner: string, status: ConfigurationItem['status']): ConfigurationItem =>
      ({
        id,
        name: `CI-${id}`,
        domain,
        category: domain === 'foundation' ? 'cost_center' : 'business_service',
        ciClass: domain === 'foundation' ? 'cmn_cost_center' : 'cmdb_ci_service_business',
        status,
        tier: 1,
        environment: 'production',
        owner,
        costCenter: 'CC-1',
        discoverySource: 'ServiceNow',
        criticality: 'mission_critical',
        metrics: { cpuUsage: 0, memoryUsage: 0, latencyMs: 0, requestsPerSec: 0, errorRate: 0, uptimePercentage: 0 },
        attributes: {},
      }) as ConfigurationItem;

    const cis: ConfigurationItem[] = [
      mkCi('ci-1', 'sell_consume', 'usr_1111111111111111', 'operational'),
      mkCi('ci-2', 'sell_consume', '', 'operational'),
      mkCi('ci-3', 'sell_consume', '', 'offline'),
      mkCi('f-1', 'foundation', 'usr_2222222222222222', 'operational'),
    ];
    const rels: CiRelationship[] = [
      { id: 'r-1', sourceId: 'ci-1', targetId: 'ci-99', type: 'consumes', status: 'healthy', trafficSpeed: 1, latencyMs: 5, bandwidthMbps: 100 },
    ];
    const bundleTables: BundleTableDef[] = [
      { name: 'cmdb_ci_service_business', label: 'Business Service', parentClass: 'cmdb_ci_service', primaryKeyRules: ['name'], csdmStage: 'Walk', description: 'Business Service' },
      { name: 'cmdb_ci_service_technical', label: 'Technical Service', parentClass: 'cmdb_ci_service', primaryKeyRules: ['name'], csdmStage: 'Walk', description: 'Technical Service' },
    ];
    const ingested: PdiIngestedTable[] = [
      { name: 'cmdb_ci_service_business', recordCount: 12, status: 'synced' },
      { name: 'cmdb_ci_service_technical', recordCount: 0, status: 'synced' },
      { name: 'core_company', recordCount: 8, status: 'synced', module: 'csdm_foundation' },
      { name: 'u_custom_payment_rail', recordCount: 5, status: 'synced', module: 'custom' },
    ];

    const serviceRes = computeBundleWaffleAndAnalysis({
      cis,
      relationships: rels,
      bundleKey: 'csdm_services',
      bundleTables,
      ingestedTables: ingested,
    });
    assert.equal(serviceRes.cells.length, 100);
    assert.equal(serviceRes.verifiedPct + serviceRes.partialPct + serviceRes.incompletePct, 100);
    assert.equal(serviceRes.total, 3);
    assert.equal(serviceRes.verifiedRaw, 1);
    assert.equal(serviceRes.partialRaw, 1);
    assert.equal(serviceRes.incompleteRaw, 1);
    assert.equal(serviceRes.discoveredCustomTables.length, 1);
    assert.ok(serviceRes.strengths.length >= 1);
    assert.ok(serviceRes.weaknesses.length >= 2);

    const foundationRes = computeBundleWaffleAndAnalysis({
      cis,
      relationships: [],
      bundleKey: 'csdm_foundation',
      bundleTables: [{ name: 'core_company', label: 'Companies', parentClass: 'core_company', primaryKeyRules: ['name'], csdmStage: 'Crawl', description: 'Companies' }],
      ingestedTables: ingested,
    });
    assert.equal(foundationRes.total, 1);
    assert.equal(foundationRes.verifiedRaw, 1, 'Foundation objects verify without cmdb_rel_ci edges');
    assert.equal(foundationRes.verifiedPct, 100);
  });
});

describe('ServiceNow policy enforcement & schema discovery persistence (PGlite)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cic-audit-pg-'));

  after(async () => {
    await enterpriseDb.close().catch(() => undefined);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('enforceRecommendedPolicies enables inactive policies via writer, respects assessment mode locks and persists schema registry', async () => {
    await withEnvAsync(
      {
        NODE_ENV: 'test',
        STORAGE_BACKEND: 'pglite',
        ALLOW_EMBEDDED_PG: 'true',
        DATA_DIR: tmpDir,
        SEED_DEMO_DATA: 'true',
        CREDENTIAL_SEAL_KEY: 'unit-test-seal-key-for-pglite-suite-32',
      },
      async () => {
        await enterpriseDb.init();
        const seededAdmin = '11111111-1111-4111-8111-111111111101';
        const custId = '22222222-2222-4222-8222-222222222201';
        const instanceId = 'inst-audit-1';

        const readFetch: typeof fetch = async (input) => {
          const url = String(input);
          if (url.includes('/api/now/table/cmdb_data_management_policy')) {
            return new Response(
              JSON.stringify({
                result: [
                  { sys_id: 'pol-inactive-1', name: 'Retire Stale Servers', active: 'false' },
                  { sys_id: 'pol-active-1', name: 'Certify Tier-1 Ownership', active: 'true' },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          if (url.includes('/api/now/table/sys_db_object')) {
            return new Response(
              JSON.stringify({
                result: [
                  { name: 'cmdb_ci_service_business', label: 'Business Service', super_class: 'cmdb_ci_service' },
                  { name: 'u_payments_ledger', label: 'Payments Ledger', super_class: 'cmdb_ci' },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          if (url.includes('/api/now/table/sys_dictionary')) {
            return new Response(
              JSON.stringify({
                result: [
                  { name: 'u_payments_ledger', element: 'u_tier', column_label: 'Tier', internal_type: 'string' },
                  { name: 'u_payments_ledger', element: 'u_contact_email', column_label: 'Contact Email', internal_type: 'email' },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          if (url.includes('/api/now/stats/')) {
            return new Response(JSON.stringify({ result: { stats: { count: 2 } } }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          if (url.includes('/api/now/table/u_payments_ledger')) {
            return new Response(
              JSON.stringify({ result: [{ sys_id: '1', u_tier: 'T1' }, { sys_id: '2', u_tier: 'T2' }] }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify({ result: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        };

        await enterpriseDb.runInActorStorage(seededAdmin, async () => {
          // 1. Unlocked non-CMDB writes enable the inactive policy via ServiceNowWriter
          const patchCalls: Array<{ url: string; body: unknown }> = [];
          const allowedWriter = createServiceNowWriter({
            baseUrl: 'https://acme.service-now.com',
            authHeader: 'Bearer test',
            dryRun: false,
            getSettings: async () => ({
              ...defaultWriteSettings(custId),
              assessmentMode: false,
              writesEnabled: true,
              nonCmdbTableWrites: true,
            }),
            http: async (url, _auth, method, body) => {
              patchCalls.push({ url, body });
              return { ok: true, status: 200, data: { result: { sys_id: 'pol-inactive-1', active: 'true' } }, rawText: '{}' };
            },
          });

          const enabledLogs = await enforceRecommendedPolicies({
            customerId: custId,
            instanceId,
            baseUrl: 'https://acme.service-now.com',
            authHeader: 'Bearer test',
            triggeredBy: 'test@ci-compass.local',
            fetchImpl: readFetch,
            writer: allowedWriter,
          });
          assert.equal(patchCalls.length, 1);
          assert.match(patchCalls[0].url, /cmdb_data_management_policy\/pol-inactive-1$/);
          assert.ok(enabledLogs.some((l) => l.policySysId === 'pol-inactive-1' && l.action === 'enabled_on_connect'));
          assert.ok(enabledLogs.some((l) => l.policySysId === 'pol-active-1' && l.action === 'already_active'));

          // 2. Assessment mode blocks activation cleanly and logs blocked_by_assessment_mode
          const lockedWriter = createServiceNowWriter({
            baseUrl: 'https://acme.service-now.com',
            authHeader: 'Bearer test',
            dryRun: false,
            getSettings: async () => applyAssessmentMode({ ...defaultWriteSettings(custId), assessmentMode: true }),
            http: async () => {
              throw new Error('HTTP must not be called in assessment mode');
            },
          });
          const blockedLogs = await enforceRecommendedPolicies({
            customerId: custId,
            instanceId,
            baseUrl: 'https://acme.service-now.com',
            authHeader: 'Bearer test',
            triggeredBy: 'test@ci-compass.local',
            fetchImpl: readFetch,
            writer: lockedWriter,
          });
          assert.ok(blockedLogs.some((l) => l.policySysId === 'pol-inactive-1' && l.action === 'blocked_by_assessment_mode'));

          // 3. Schema discovery registers custom u_* tables and PII field metadata without storing raw PII values
          const discovery = await discoverAndPersistSchemaRegistry({
            customerId: custId,
            instanceId,
            baseUrl: 'https://acme.service-now.com',
            authHeader: 'Bearer test',
            fetchImpl: readFetch,
          });
          const customTable = discovery.tables.find((t) => t.tableName === 'u_payments_ledger');
          assert.ok(customTable);
          assert.equal(customTable!.isCustomTable, true);
          assert.equal(customTable!.customFieldCount, 2);
          assert.equal(customTable!.piiFieldCount, 1);

          const customProfile = discovery.profiles.find((p) => p.tableName === 'u_payments_ledger');
          assert.ok(customProfile);
          assert.deepEqual(customProfile!.piiFieldsRedacted, ['u_contact_email']);
          assert.equal(customProfile!.fieldFillRates.u_tier, 100);
          assert.equal(customProfile!.fieldFillRates.u_contact_email, undefined);
        });
      },
    );
  });

  test('registered instances block legacy env secrets, env URL exposure and automatic env connect', async () => {
    await withEnvAsync(
      {
        NODE_ENV: 'test',
        STORAGE_BACKEND: 'pglite',
        ALLOW_EMBEDDED_PG: 'true',
        DATA_DIR: tmpDir,
        SEED_DEMO_DATA: 'true',
        CREDENTIAL_SEAL_KEY: 'unit-test-seal-key-for-pglite-suite-32',
        SERVICENOW_INSTANCE_URL: 'https://dev190272.service-now.com',
        SERVICENOW_CLIENT_ID: 'env-client-id',
        SERVICENOW_CLIENT_SECRET: 'env-client-secret',
        SERVICENOW_USERNAME: 'env-user',
        SERVICENOW_PASSWORD: 'env-password',
        ALLOW_LEGACY_ENV_PDI_AUTOCONNECT: undefined,
      },
      async () => {
        await enterpriseDb.init();
        const seededAdmin = '11111111-1111-4111-8111-111111111101';
        await enterpriseDb.runInActorStorage(seededAdmin, async () => {
          const state = enterpriseDb.getState();
          const now = new Date().toISOString();
          state.servicenow_instances.push({
            id: 'inst-registered-pg-1',
            customerId: state.customers[0].id,
            projectId: state.projects[0].id,
            name: 'Registered Customer PDI',
            instanceUrl: 'https://dev351573.service-now.com',
            instanceHost: 'dev351573.service-now.com',
            environmentType: 'pdi',
            authMethod: 'oauth_password',
            releaseFamily: 'Brazil',
            csdmVersion: 'csdm5',
            pollSchedule: 'manual',
            gdprPiiMinimization: true,
            status: 'error',
            lastError: 'access_denied',
            createdAt: now,
            createdBy: seededAdmin,
            updatedAt: now,
          });
          enterpriseDb.save();

          assert.equal(isLegacyEnvSecretsEnabled(), false);
          assert.equal(envSecretsUsableFor(new URL('https://dev190272.service-now.com')), false);

          const runtime = new PdiRuntimeStore(() => {});
          const safe = runtime.buildSafePdiConfig();
          assert.equal(safe.instanceUrl, '');
          assert.equal(safe.connected, false);
          assert.equal(safe.hasEnvCredentials, false);
          assert.deepEqual(safe.missingEnvKeys, []);

          const autoRes = await runtime.attemptAutoConnectFromEnv('replace');
          assert.equal(autoRes.success, false);
          assert.match(autoRes.message || '', /disabled while registered instances exist/i);
          assert.equal(runtime.pdiConfig.connected, false);
          assert.equal(runtime.pdiConfig.instanceUrl, '');
          await assert.rejects(() => runtime.ensureValidPdiAuth(), /No ServiceNow instance is connected/i);
        });
      },
    );
  });
});
