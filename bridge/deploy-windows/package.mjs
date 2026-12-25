// Copies what the relay needs on a server into one folder: the relay modules,
// package.json + lock (SETUP.bat runs `npm ci`), and the deploy scripts.
// Usage: node bridge/deploy-windows/package.mjs <folder>
// Overwrites those files only; leaves node_modules, bin/ and anything else there alone.
// Also writes SHA256SUMS for the relay files and scripts, which UPDATE-RELAY.bat
// checks before it installs a staged "update" folder (a half-copied folder is
// refused instead of installed).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const bridge = join(here, '..');
const out = process.argv[2];
if (!out) { console.error('usage: node bridge/deploy-windows/package.mjs <folder>'); process.exit(2); }

const files = [
  [bridge, ['relay.mjs', 'lobby.mjs', 'frame.mjs', 'limits.mjs', 'policy.mjs', 'resource.mjs', 'package.json', 'package-lock.json']],
  [here, ['SETUP.bat', 'UPDATE-RELAY.bat', 'start-relay.bat', 'README.md']],
  [here, ['relay-settings.bat'], true], // optional: a public copy of the repo has none
];
mkdirSync(out, { recursive: true });
const sums = [];
for (const [dir, names, optional] of files) {
  for (const n of names) {
    if (optional && !existsSync(join(dir, n))) continue;
    copyFileSync(join(dir, n), join(out, n));
    if (!optional) sums.push(createHash('sha256').update(readFileSync(join(dir, n))).digest('hex') + '  ' + n);
    console.log('copied', n);
  }
}
writeFileSync(join(out, 'SHA256SUMS'), sums.join('\r\n') + '\r\n');
console.log('wrote SHA256SUMS');
