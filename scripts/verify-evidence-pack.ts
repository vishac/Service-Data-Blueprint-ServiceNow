/**
 * Checks a CI Compass evidence pack file offline: recomputes its SHA-256 over the canonical JSON
 * and compares it with the digest in the file. Needs no access to CI Compass or ServiceNow.
 *
 *   npm run verify-evidence -- ci-compass-evidence-....json      (or node dist/verify-evidence-pack.cjs <file>)
 *
 * Exit 0: unchanged since it was issued. Exit 1: changed, or not a pack. To confirm who issued
 * it, compare the digest with the EVIDENCE_PACK_EXPORTED entry in CI Compass's audit log.
 */
import fs from 'node:fs';
import { CANONICALIZATION, verifyEvidencePack } from '../src/server/evidencePack.ts';

const file = process.argv[2];
if (!file) {
  console.error('Usage: verify-evidence-pack <pack.json>');
  process.exit(2);
}
let parsed: unknown;
try {
  parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`Cannot read ${file}: ${(err as Error).message}`);
  process.exit(1);
}
const v = verifyEvidencePack(parsed);
if (!v.ok) {
  console.error(v.error);
  process.exit(1);
}
const p = parsed as { status?: string; instance?: string; generatedAt?: string; ruleSet?: string };
console.log(`Pack:      ${p.status?.toUpperCase()} | instance ${p.instance} | ${p.generatedAt} | rule set ${p.ruleSet}`);
console.log(`Claimed:   ${v.claimed}`);
console.log(`Computed:  ${v.computed}   (${CANONICALIZATION})`);
console.log(v.matches ? 'OK: unchanged since it was issued.' : 'CHANGED: the contents do not match the digest.');
process.exit(v.matches ? 0 : 1);
