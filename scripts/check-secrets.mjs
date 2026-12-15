// Fails if secrets are tracked by git. Runs locally and in CI; makes no network calls.
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const tracked = execSync('git ls-files -z', { encoding: 'utf8' }).split('\0').filter(Boolean);
const errors = [];

for (const f of tracked) {
  if (/(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example')) errors.push(`${f}: env file is tracked by git`);
}

const rules = [
  [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'private key'],
  [/AIza[0-9A-Za-z_\-]{35}/, 'Google API key'],
  [/gh[pousr]_[0-9A-Za-z]{36,}/, 'GitHub token'],
  [/xox[abpr]-[0-9A-Za-z-]{10,}/, 'Slack token'],
  [/AKIA[0-9A-Z]{16}/, 'AWS access key id'],
  [/postgres(ql)?:\/\/[^:\s"'`]+:(?!<|\$\{)[^@\s"'`]{6,}@/, 'database URL with inline password'],
  [/\b(SERVICENOW|SN|PDI|AZURE_AD|ENTRA)_(PASSWORD|CLIENT_SECRET)\s*=\s*["']?(?![@$<])[^"'\s]{4,}/, 'ServiceNow/Azure secret assignment'],
];
for (const f of tracked) {
  if (f.endsWith('.env.example') || /\.(png|jpe?g|gif|pdf|ico|woff2?|lock)$/.test(f) || f === 'bun.lock') continue;
  let text;
  try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
  text.split('\n').forEach((line, i) => {
    for (const [re, label] of rules) if (re.test(line)) errors.push(`${f}:${i + 1}: possible ${label}`);
  });
}

if (errors.length) {
  console.error('Secret check FAILED:\n  ' + errors.join('\n  '));
  console.error('\nRemove the file from git (git rm --cached <file>) and rotate the credential: it stays in git history.');
  process.exit(1);
}
console.log(`Secret check passed (${tracked.length} tracked files scanned).`);
