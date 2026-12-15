/**
 * Fact-check gate.
 *
 * 1. Every ServiceNow table the app presents must be listed in facts/servicenow-tables.json.
 *    A table that is not listed fails the gate: new claims need a reviewer.
 * 2. Each registry entry carries a status:
 *      verified   - checked against a ServiceNow doc or a live instance; `source` required
 *      unverified - not checked yet (warning; failure with --strict)
 *      rejected   - confirmed not to exist; always fails the gate while still referenced
 * 3. facts/forbidden-claims.json lists phrases known to be false; any hit in src/ or
 *    server.ts fails the gate.
 *
 * Usage: npx tsx scripts/fact-check.ts [--strict] [--write-missing]
 */
import fs from 'node:fs';
import path from 'node:path';
import { collectTableClaims } from './lib-tables.ts';

type Status = 'verified' | 'unverified' | 'rejected';
type Entry = { status: Status; source?: string; note?: string };
type Registry = { _readme?: string; tables: Record<string, Entry> };
type Forbidden = { pattern: string; flags?: string; reason: string; source: string }[];

const root = path.resolve(import.meta.dirname, '..');
const regPath = path.join(root, 'facts/servicenow-tables.json');
const forbiddenPath = path.join(root, 'facts/forbidden-claims.json');
const strict = process.argv.includes('--strict');
const writeMissing = process.argv.includes('--write-missing');

const registry: Registry = JSON.parse(fs.readFileSync(regPath, 'utf8'));
const claims = collectTableClaims();
const errors: string[] = [];
const warnings: string[] = [];

// --- 1 & 2: table registry ---
const missing: string[] = [];
for (const [name, claim] of claims) {
  const e = registry.tables[name];
  if (!e) { missing.push(name); (writeMissing ? warnings : errors).push(`UNREVIEWED table "${name}" (from ${claim.sources.join(', ')}) is not in facts/servicenow-tables.json`); continue; }
  if (e.status === 'rejected') errors.push(`REJECTED table "${name}" is still shown by the app: ${e.note ?? ''}`);
  else if (e.status === 'verified' && !e.source) errors.push(`table "${name}" is marked verified without a source`);
  else if (e.status === 'unverified') (strict ? errors : warnings).push(`unverified table "${name}"`);
}
for (const name of Object.keys(registry.tables)) {
  if (!claims.has(name)) warnings.push(`registry entry "${name}" is no longer used by the app (safe to delete)`);
}
if (writeMissing && missing.length) {
  for (const n of missing.sort()) registry.tables[n] = { status: 'unverified' };
  registry.tables = Object.fromEntries(Object.entries(registry.tables).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(regPath, JSON.stringify(registry, null, 2) + '\n');
  console.log(`Added ${missing.length} unreviewed table(s) to the registry as "unverified".`);
}

// --- 3: forbidden claims ---
const forbidden: Forbidden = fs.existsSync(forbiddenPath) ? JSON.parse(fs.readFileSync(forbiddenPath, 'utf8')) : [];
const files: string[] = [path.join(root, 'server.ts')];
const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(tsx?|md)$/.test(f.name)) files.push(p); } };
walk(path.join(root, 'src'));
for (const rule of forbidden) {
  const re = new RegExp(rule.pattern, rule.flags ?? 'i');
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (re.test(line)) errors.push(`FORBIDDEN claim in ${path.relative(root, f)}:${i + 1} — ${rule.reason} (source: ${rule.source})`);
    });
  }
}

// --- report ---
const counts = { verified: 0, unverified: 0, rejected: 0 } as Record<Status, number>;
for (const name of claims.keys()) { const s = registry.tables[name]?.status; if (s) counts[s]++; }
console.log(`Fact-check: ${claims.size} table claims | verified ${counts.verified} | unverified ${counts.unverified} | rejected ${counts.rejected} | unreviewed ${missing.length}`);
if (warnings.length && (process.env.VERBOSE || strict)) warnings.forEach((w) => console.log(`  warn: ${w}`));
else if (warnings.length) console.log(`  ${warnings.length} warning(s); set VERBOSE=1 to list them`);
errors.forEach((e) => console.error(`  FAIL: ${e}`));
process.exit(errors.length ? 1 : 0);
