/**
 * OPTIONAL, MANUAL, READ-ONLY: checks each table in facts/servicenow-tables.json against
 * sys_db_object on a ServiceNow instance you own and prints the result.
 *
 * It never runs in CI and never writes to the instance. It sends one GET per table.
 * Pass --apply to record "verified" (with the instance + date as source) for tables found.
 * Tables NOT found are only annotated: a missing plugin on a PDI does not prove the
 * table is made up, so a human decides whether to mark it "rejected".
 *
 * Env: SERVICENOW_INSTANCE_URL, SERVICENOW_USERNAME, SERVICENOW_PASSWORD (basic auth).
 * Usage: npx tsx scripts/verify-tables-against-pdi.ts [--apply]
 */
import fs from 'node:fs';
import path from 'node:path';

const { SERVICENOW_INSTANCE_URL: base, SERVICENOW_USERNAME: user, SERVICENOW_PASSWORD: pass } = process.env;
if (!base || !user || !pass) {
  console.error('Set SERVICENOW_INSTANCE_URL, SERVICENOW_USERNAME and SERVICENOW_PASSWORD first.');
  process.exit(2);
}
const apply = process.argv.includes('--apply');
const regPath = path.resolve(import.meta.dirname, '../facts/servicenow-tables.json');
const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
const auth = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
const host = new URL(base).host;
const today = new Date().toISOString().slice(0, 10);
let found = 0, absent = 0;

for (const name of Object.keys(reg.tables)) {
  const url = `${base.replace(/\/$/, '')}/api/now/table/sys_db_object?sysparm_query=name=${encodeURIComponent(name)}&sysparm_fields=name,label,super_class&sysparm_limit=1`;
  const r = await fetch(url, { headers: { Authorization: auth, Accept: 'application/json' } });
  if (!r.ok) { console.error(`${name}: HTTP ${r.status}`); if (r.status === 401) process.exit(1); continue; }
  const hit = (await r.json()).result?.[0];
  if (hit) {
    found++;
    console.log(`FOUND   ${name}  (${hit.label})`);
    if (apply && reg.tables[name].status !== 'rejected') reg.tables[name] = { status: 'verified', source: `sys_db_object on ${host}, ${today}` };
  } else {
    absent++;
    console.log(`ABSENT  ${name}`);
    if (apply && reg.tables[name].status === 'unverified') reg.tables[name].note = `not in sys_db_object on ${host} (${today}); may need a plugin, or may not exist`;
  }
}
if (apply) fs.writeFileSync(regPath, JSON.stringify(reg, null, 2) + '\n');
console.log(`\n${found} found, ${absent} absent${apply ? ' (registry updated)' : ' (dry run; pass --apply to record)'}`);
