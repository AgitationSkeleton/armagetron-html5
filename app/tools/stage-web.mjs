// Stages the built web client for the app shells (docs/html5/APPS.md).
//
//   node app/tools/stage-web.mjs [--from=DIR] [--relay=wss://...]
//
// Copies web/dist-m1/ (or --from) into app/build/web/, without sw.js: the apps
// carry their files already, so the service worker would only cache them a
// second time. Before copying, it checks the four game files against the
// SHA-256 hashes stamped into sw.js (web/tools/stamp-sw.mjs), so a dist that is
// halfway through a rebuild is refused instead of packaged.
//
// It writes index.html, which both shells open first, sending the page on to
// armagetronad.html. The app shells have their own origins (https://localhost
// on Android, app://game on the desktop), where the page stays offline unless
// it gets ?bridge=<relay> (web/library_bridge.js). The relay comes from
// --relay or ARMAGETRON_RELAY_URL; without one the apps play local games only.

import { cpSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, basename } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const arg = (name) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : null;
};

const from = resolve(arg('from') || join(repo, 'web', 'dist-m1'));
const out = join(repo, 'app', 'build', 'web');
const relay = (arg('relay') ?? process.env.ARMAGETRON_RELAY_URL ?? '').trim();

const fail = (msg) => { console.error('stage-web: ' + msg); process.exit(1); };

if (!existsSync(join(from, 'armagetronad.html'))) fail(`${from} has no armagetronad.html: build the web client first`);
if (relay && !/^wss?:\/\/[^\s"'<>\\]+$/.test(relay)) fail(`relay must be a ws:// or wss:// URL, got ${relay}`);

// The build's own hashes, from sw.js.
const sw = readFileSync(join(from, 'sw.js'), 'utf8');
const m = /const AA_PRECACHE = (\{.*?\});/.exec(sw);
if (!m) fail('sw.js has no AA_PRECACHE: is this a stamped build?');
const pre = JSON.parse(m[1]);
for (const [file, want] of Object.entries(pre.files)) {
  const p = join(from, file);
  if (!existsSync(p)) fail(`${file} is missing from ${from}`);
  const got = createHash('sha256').update(readFileSync(p)).digest('hex');
  if (got !== want) fail(`${file} does not match sw.js (a rebuild in progress?): try again when it is done`);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(from, out, { recursive: true, filter: (src) => basename(src) !== 'sw.js' });

const target = 'armagetronad.html' + (relay ? '?bridge=' + encodeURIComponent(relay) : '');
writeFileSync(join(out, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Armagetron_HTML5</title>
<style>html,body{margin:0;height:100%;background:#111}</style>
<script>location.replace(${JSON.stringify(target)});</script>
</head><body></body></html>
`);
writeFileSync(join(out, 'app-build.json'), JSON.stringify({ build: pre.version, relay: relay || null }, null, 2) + '\n');

console.log(`stage-web: ${from} -> ${out} (build ${pre.version}, ${relay ? 'relay ' + relay : 'no relay: local games only'})`);
