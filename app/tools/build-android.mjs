// Builds the Android app: stages the web client, syncs it into the Capacitor
// project, and builds a debug APK and a signed release APK into app/dist/android/.
//
//   node app/tools/build-android.mjs [--version=0.1.0] [--code=N] [--debug-only] [--relay=wss://...]
//
// --code defaults to the commit time in minutes since 2020.
//
// Toolchain: JDK 21 (JAVA_HOME, else the newest C:\Program Files\Java\jdk-21*)
// and the Android SDK (ANDROID_HOME, else %LOCALAPPDATA%\Android\Sdk).
//
// Signing (docs/html5/APPS.md): app/build.gradle reads ARMAGETRON_KEYSTORE,
// ARMAGETRON_KEYSTORE_PASSWORD, ARMAGETRON_KEY_ALIAS, ARMAGETRON_KEY_PASSWORD.
// If ARMAGETRON_KEYSTORE is not set, this script fills all four from the
// gitignored app/signing.local.json:
//   { "keystore": "D:/.../release.jks", "notes": "D:/.../release.txt" }
// where notes is a text file with "Key alias:", "Keystore password:" and
// "Key password:" lines (ShareDoom's key notes have that form), or with
// "alias", "storePassword" and "keyPassword" given in the JSON itself.
// The values go to Gradle's environment only and are never printed.

import { existsSync, readFileSync, readdirSync, mkdirSync, copyFileSync, statSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '..');
const mobile = join(appDir, 'mobile');
const android = join(mobile, 'android');
const out = join(appDir, 'dist', 'android');

const arg = (name) => {
  const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? null : a.slice(name.length + 3);
};
const version = arg('version') || JSON.parse(readFileSync(join(mobile, 'package.json'), 'utf8')).version;
// versionCode: --code, else minutes from 2020 to the commit's time, so every commit
// installs as an update, and a build of the public copy (made later, with a
// shorter history) still installs over a build of the private one.
const commits = () => {
  const r = spawnSync('git', ['log', '-1', '--format=%ct'], { cwd: appDir, encoding: 'utf8', windowsHide: true });
  const t = r.status === 0 ? Number(r.stdout.trim()) : NaN;
  return t > 1577836800 ? String(Math.floor((t - 1577836800) / 60)) : '';
};
const code = arg('code') || commits() || '1';
const debugOnly = arg('debug-only') !== null;
const fail = (msg) => { console.error('build-android: ' + msg); process.exit(1); };
if (!/^\d+\.\d+\.\d+$/.test(version)) fail('--version must be x.y.z');
if (!/^\d+$/.test(code)) fail('--code must be a number');

const env = { ...process.env };

// JDK 21 and the SDK
if (!env.JAVA_HOME) {
  const base = 'C:\\Program Files\\Java';
  const jdk = existsSync(base) && readdirSync(base).filter((d) => /^jdk-21/.test(d)).sort().pop();
  if (!jdk) fail('no JAVA_HOME and no C:\\Program Files\\Java\\jdk-21*: install JDK 21');
  env.JAVA_HOME = join(base, jdk);
}
if (!env.ANDROID_HOME) env.ANDROID_HOME = env.ANDROID_SDK_ROOT || join(env.LOCALAPPDATA || '', 'Android', 'Sdk');
if (!existsSync(join(env.ANDROID_HOME, 'platforms'))) fail(`no Android SDK at ${env.ANDROID_HOME}: set ANDROID_HOME`);
console.log(`build-android: JAVA_HOME=${env.JAVA_HOME} ANDROID_HOME=${env.ANDROID_HOME}`);

// The signing key, unless the environment already names it
let signed = !!env.ARMAGETRON_KEYSTORE;
const local = join(appDir, 'signing.local.json');
if (!signed && existsSync(local) && !debugOnly) {
  const cfg = JSON.parse(readFileSync(local, 'utf8'));
  let { alias, storePassword, keyPassword } = cfg;
  if (cfg.notes) {
    const text = readFileSync(cfg.notes, 'utf8');
    const line = (label) => (new RegExp('^\\s*' + label + ':[ \\t]*(\\S+)', 'mi').exec(text) || [])[1];
    alias ??= line('Key alias');
    storePassword ??= line('Keystore password');
    keyPassword ??= line('Key password');
  }
  if (!cfg.keystore || !existsSync(cfg.keystore)) fail('signing.local.json: keystore not found');
  if (!alias || !storePassword || !keyPassword) fail('signing.local.json: alias or passwords missing');
  Object.assign(env, {
    ARMAGETRON_KEYSTORE: cfg.keystore,
    ARMAGETRON_KEYSTORE_PASSWORD: storePassword,
    ARMAGETRON_KEY_ALIAS: alias,
    ARMAGETRON_KEY_PASSWORD: keyPassword,
  });
  signed = true;
}
if (!debugOnly) console.log(`build-android: release APK ${signed ? 'signed with ' + env.ARMAGETRON_KEYSTORE : 'UNSIGNED (no key given)'}`);

const run = (cmd, args, cwd) => {
  console.log(`build-android: ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32', windowsHide: true });
  if (r.status !== 0) fail(`${cmd} failed (${r.status})`);
};

const relay = arg('relay');
run('node', [join(here, 'stage-web.mjs'), ...(relay ? [`--relay=${relay}`] : [])], appDir);
run('npx', ['cap', 'sync', 'android'], mobile);

const gradlew = join(android, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const tasks = debugOnly ? ['assembleDebug'] : ['assembleDebug', 'assembleRelease'];
run(gradlew, [...tasks, `-PversionCode=${code}`, `-PversionName=${version}`, '--no-daemon'], android);

mkdirSync(out, { recursive: true });
const apks = join(android, 'app', 'build', 'outputs', 'apk');
const copies = [[join(apks, 'debug', 'app-debug.apk'), `Armagetron_HTML5-${version}-android-debug.apk`]];
if (!debugOnly) {
  const rel = signed ? 'app-release.apk' : 'app-release-unsigned.apk';
  copies.push([join(apks, 'release', rel), `Armagetron_HTML5-${version}-android${signed ? '' : '-unsigned'}.apk`]);
}
for (const [from, name] of copies) {
  if (!existsSync(from)) fail(`${from} was not built`);
  rmSync(join(out, name), { force: true });
  copyFileSync(from, join(out, name));
  console.log(`build-android: ${join(out, name)} (${(statSync(from).size / 1048576).toFixed(1)} MB)`);
}
