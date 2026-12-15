/**
 * Operator control for assessment mode (docs/ASSESSMENT-MODE.md).
 *
 * An administrator can turn assessment mode on and off in the app (ADMIN > Assessment mode). This
 * script does the same for an operator with access to the deployment, for example when no admin
 * can sign in. Either way the reason goes into the audit log and the mode history.
 *
 *   npm run assessment-mode -- status [--tenant default]
 *   npm run assessment-mode -- on  --by "name" --reason "why"
 *   npm run assessment-mode -- off --by "name" --reason "why"
 *
 * Clearing it leaves ServiceNow writes OFF; an admin switches them back on in the app if needed.
 * If CI_COMPASS_ASSESSMENT_MODE=true is set for the deployment, the mode cannot be cleared here.
 */
import 'dotenv/config';
import { enterpriseDb } from '../src/server/database.ts';
import {
  ASSESSMENT_MODE_ENV,
  DEFAULT_TENANT_ID,
  assessmentModeForcedByEnv,
  getWriteSettingsStore,
} from '../src/server/serviceNowWriteSettings.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  const cmd = process.argv[2];
  if (!cmd || !['status', 'on', 'off'].includes(cmd)) {
    console.error('Usage: assessment-mode status|on|off [--tenant id] --by "name" --reason "text"');
    return 2;
  }
  const tenantId = arg('tenant') || DEFAULT_TENANT_ID;
  await enterpriseDb.init();
  try {
    const store = getWriteSettingsStore();
    const before = await store.get(tenantId);
    const show = (s: typeof before) =>
      `tenant ${tenantId}: assessment mode ${s.assessmentMode ? `ON (${s.assessmentModeSource}${s.assessmentModeSince ? `, since ${s.assessmentModeSince}` : ''})` : 'OFF'}, ` +
      `writes ${s.writesEnabled ? 'ON' : 'OFF'}, non-CMDB writes ${s.nonCmdbTableWrites ? 'ON' : 'OFF'}`;
    if (cmd === 'status') {
      console.log(show(before));
      return 0;
    }
    const by = (arg('by') || '').trim();
    const reason = (arg('reason') || '').trim();
    if (!by || !reason) {
      console.error('--by and --reason are required: both go into the audit log.');
      return 2;
    }
    if (cmd === 'off' && assessmentModeForcedByEnv()) {
      console.error(`${ASSESSMENT_MODE_ENV} is set for this deployment: remove it from the app settings to clear assessment mode.`);
      return 1;
    }
    const want = cmd === 'on';
    if (before.assessmentMode === want && before.assessmentModeSource !== 'env') {
      console.log(`No change. ${show(before)}`);
      return 0;
    }
    const after = await enterpriseDb.runOutsideRequest(async () => {
      const next = await store.update(tenantId, { assessmentMode: want }, `operator:${by}`, reason);
      enterpriseDb.appendAudit({
        actorId: `operator:${by}`,
        actorEmail: '',
        actorRole: 'operator',
        action: want ? 'ASSESSMENT_MODE_ENABLED' : 'ASSESSMENT_MODE_CLEARED',
        entityType: 'servicenow_write_settings',
        entityId: tenantId,
        details: { reason, via: 'scripts/assessment-mode.ts', writesEnabled: next.writesEnabled },
        ipAddress: '',
      });
      return next;
    });
    console.log(show(after));
    if (!want) console.log('ServiceNow writes are still OFF. An administrator can switch them on in ADMIN > Assessment mode.');
    return 0;
  } finally {
    await enterpriseDb.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err?.message || err);
    process.exit(1);
  },
);
