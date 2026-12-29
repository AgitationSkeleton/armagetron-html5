#!/usr/bin/env node
// A CPU profile of the page on an emulated phone, headless but on the real GPU.
//
//   node web/tools/perf/cpu-profile.mjs --chrome PATH [--url URL] [--cpu 2]
//        [--settle 12] [--seconds 8] [--mobile 915,412,2.625] [--port 9334] [--top 40]
//
// Launches headless Chrome with ANGLE on Direct3D 11 (so WebGL runs on this
// machine's GPU instead of SwiftShader, whose software rasteriser swamps every
// other cost), emulates the phone's viewport and touch, waits for the page's
// "[BOOT] autostart" line plus --settle seconds (the title screen's bot match
// is a steady load with no input), throttles the CPU --cpu times, counts the
// game's swaps (glFlush/glFinish) and records a V8 CPU profile for --seconds.
// Prints swaps per second and the functions with the most self time.
//
// As with everything under web/tools/perf: one desktop's numbers. The ratios
// between functions travel; the milliseconds are not a phone's.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const opt = { url: 'http://127.0.0.1:8000/armagetronad.html', cpu: 2, settle: 12, seconds: 8,
  mobile: '915,412,2.625', port: 9334, top: 40, chrome: null, who: '' };
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i].replace(/^--/, ''), v = process.argv[++i];
  opt[k] = ['cpu', 'settle', 'seconds', 'port', 'top'].includes(k) ? Number(v) : v;
}
if (!opt.chrome) { console.error('--chrome PATH is required'); process.exit(2); }
const [mw, mh, dpr] = opt.mobile.split(',').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profileDir = mkdtempSync(join(tmpdir(), 'aa-prof-'));
const chrome = spawn(opt.chrome, ['--headless=new', '--use-angle=d3d11', '--enable-gpu',
  `--remote-debugging-port=${opt.port}`, `--user-data-dir=${profileDir}`, '--no-first-run',
  '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  'about:blank'], { stdio: 'ignore', windowsHide: true });

let ws, id = 0;
const pending = new Map(), logs = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params }));
});
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${opt.port}/json`)).json()).find((t) => t.type === 'page'); } catch (e) { /* not up yet */ }
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map((a) => a.value ?? '').join(' '));
  });
  await send('Runtime.enable');
  await send('Profiler.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: mw, height: mh, deviceScaleFactor: dpr, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source:
    "window.__sw=0;for(const C of [window.WebGLRenderingContext,window.WebGL2RenderingContext]){if(!C)continue;for(const m of ['flush','finish']){const o=C.prototype[m];C.prototype[m]=function(){window.__sw++;return o.apply(this,arguments)}}}" });
  await send('Page.navigate', { url: opt.url });
  for (let t = 0; t < 900 && !logs.some((l) => l.includes('[BOOT] autostart')); t++) await sleep(100);
  await sleep(opt.settle * 1000);
  const gpu = (await send('Runtime.evaluate', { returnByValue: true, expression:
    '(()=>{const g=document.createElement("canvas").getContext("webgl");const e=g&&g.getExtension("WEBGL_debug_renderer_info");return e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):"?"})()' })).result.value;
  await send('Emulation.setCPUThrottlingRate', { rate: opt.cpu });
  await sleep(1500);
  const sw0 = (await send('Runtime.evaluate', { expression: 'window.__sw', returnByValue: true })).result.value;
  await send('Profiler.setSamplingInterval', { interval: 200 });
  await send('Profiler.start');
  await sleep(opt.seconds * 1000);
  const { profile } = await send('Profiler.stop');
  const sw1 = (await send('Runtime.evaluate', { expression: 'window.__sw', returnByValue: true })).result.value;

  // self time per function, from the sample counts
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const hits = new Map();
  for (const s of profile.samples) hits.set(s, (hits.get(s) || 0) + 1);
  const dt = (profile.endTime - profile.startTime) / 1000 / profile.samples.length;   // ms per sample
  const self = new Map();
  for (const [nid, c] of hits) {
    const f = byId.get(nid).callFrame;
    const key = (f.functionName || '(anonymous)') + (f.url ? ' ' + f.url.split('/').pop() + ':' + f.lineNumber : '');
    self.set(key, (self.get(key) || 0) + c * dt);
  }
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  console.log(`GPU ${gpu}`);
  // busy time per swap: steadier than swaps/s, which moves with how much the title match draws
  const busy = total - (self.get('(idle)') || 0);
  console.log(`cpu x${opt.cpu}: ${((sw1 - sw0) / opt.seconds).toFixed(1)} swaps/s over ${opt.seconds}s; ` +
    `busy ${busy.toFixed(0)} of ${total.toFixed(0)} ms = ${(busy / Math.max(1, sw1 - sw0)).toFixed(1)} ms per swap`);
  for (const [k, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, opt.top))
    console.log(`${(100 * ms / total).toFixed(1).padStart(5)}%  ${ms.toFixed(0).padStart(6)} ms  ${k}`);
  // --who a,b: who calls these (the sample counts of each caller chain, 4 frames up)
  if (opt.who) {
    const parent = new Map();
    for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
    const label = (n) => (n.callFrame.functionName || '(anon)') + (n.callFrame.url ? '' : '');
    for (const name of opt.who.split(',')) {
      const chains = new Map();
      for (const [nid, c] of hits) {
        if (byId.get(nid).callFrame.functionName !== name) continue;
        const up = []; let p = parent.get(nid);
        while (p && up.length < 6) { up.push(label(byId.get(p))); p = parent.get(p); }
        const k = up.join(' < '); chains.set(k, (chains.get(k) || 0) + c * dt);
      }
      console.log(`-- callers of ${name}`);
      for (const [k, ms] of [...chains].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`${ms.toFixed(0).padStart(6)} ms  ${k}`);
    }
  }
} finally {
  try { ws && ws.close(); } catch (e) { /* closed */ }
  chrome.kill();
  await sleep(500);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
