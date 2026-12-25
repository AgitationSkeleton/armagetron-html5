// Security audit fixes (2026-12): each test here failed against the relay as it
// was before the fix it names. Ports 4581-4585 are used only here.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import http from 'node:http';
import { WebSocket } from 'ws';
import { encode, decode, TYPE } from '../frame.mjs';
import { startRelay } from '../relay.mjs';
import { checkDestination } from '../policy.mjs';
import { logLimiter } from '../limits.mjs';

async function echoServer(port) {
  const sock = dgram.createSocket('udp4');
  sock.on('message', (msg, rinfo) => sock.send(Buffer.concat([Buffer.from('pong:'), msg]), rinfo.port, rinfo.address));
  await new Promise((res) => sock.bind(port, '127.0.0.1', res));
  return sock;
}
function attempt(url, headers = {}) {
  return new Promise((res) => {
    const ws = new WebSocket(url, { headers });
    ws.binaryType = 'nodebuffer';
    ws.once('open', () => res({ ok: true, ws }));
    ws.once('unexpected-response', (_req, r) => res({ ok: false, status: r.statusCode }));
    ws.once('error', () => res({ ok: false, status: 0 }));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Every frame the relay sends, collected.
function collect(ws) {
  const frames = [];
  ws.on('message', (d) => frames.push(decode(Buffer.from(d))));
  return frames;
}
async function relayOn(t, options) {
  const relay = startRelay({ port: 0, allowPrivate: true, ...options });
  t.after(() => relay.close());
  await relay.ready;
  return relay;
}
const bind = (handle) => encode({ type: TYPE.BIND, handle, port: 0, addr: '' });
const close = (handle) => encode({ type: TYPE.CLOSE, handle, port: 0, addr: '' });
const data = (handle, addr, port, text = 'ping') => encode({ type: TYPE.DATA, handle, port, addr, payload: Buffer.from(text) });

// Before: a DATA frame awaiting a DNS lookup, followed by CLOSE (or a
// disconnect), made sock.send() throw on a closed socket inside an async
// handler -- an unhandled rejection, which ends the Node process: one
// WebSocket message took the relay down for every player.
test('a CLOSE or a disconnect during a name lookup does not crash the relay', async (t) => {
  const server = await echoServer(4581);
  t.after(() => server.close());
  const rejections = [];
  const onRejection = (e) => rejections.push(e);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));
  const lookup = () => sleep(30).then(() => '127.0.0.1');
  const relay = await relayOn(t, { lookup });
  for (const how of ['close', 'disconnect']) {
    const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
    const frames = collect(ws);
    ws.send(bind(1));
    while (!frames.some((f) => f.type === TYPE.BOUND)) await sleep(5);
    ws.send(data(1, 'slow.example', 4581));
    if (how === 'close') ws.send(close(1)); else ws.terminate();
    await sleep(100);
    if (how === 'close') ws.close();
  }
  assert.deepEqual(rejections.map(String), []);
  // and the relay still answers
  const { ok } = await attempt('ws://127.0.0.1:' + relay.port);
  assert.ok(ok);
});

// Before: two BINDs of one handle in one burst each made a socket (the
// "already bound" check looked only at sockets whose bind had finished); the
// first was then forgotten and never closed. Repeating that leaked UDP sockets
// without limit. A disconnect during a bind leaked the socket the same way.
test('a doubled BIND or a disconnect during a bind leaks no UDP socket', async (t) => {
  const relay = await relayOn(t, {});
  const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
  const frames = collect(ws);
  ws.send(bind(1));
  ws.send(bind(1));
  await sleep(100);
  assert.equal(frames.filter((f) => f.type === TYPE.BOUND).length, 1);
  assert.equal(frames.filter((f) => f.type === TYPE.ERROR).length, 1);
  ws.close();
  const second = (await attempt('ws://127.0.0.1:' + relay.port)).ws;
  second.send(bind(1));
  second.send(bind(2));
  second.terminate();
  await sleep(150);
  assert.equal(relay.udpCount(), 0, 'every UDP socket the relay made is closed again');
});

// Before: BIND then CLOSE, over and over, made a fresh UDP socket and a log
// line each time with no limit.
test('BINDs are rate limited per connection', async (t) => {
  const lines = [];
  const relay = await relayOn(t, { log: (m) => lines.push(m) });
  const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
  const frames = collect(ws);
  for (let i = 0; i < 200; i++) { ws.send(bind(1)); ws.send(close(1)); }
  await sleep(300);
  const refused = frames.filter((f) => f.type === TYPE.ERROR && /too many binds/.test(f.payload.toString())).length;
  assert.ok(refused >= 200 - 20, 'refused ' + refused + ' of 200 binds');
  assert.ok(lines.length < 100, lines.length + ' log lines');
  ws.close();
});

// Before: the game socket took the ws default of 100 MiB per message, so a few
// clients could make the relay buffer gigabytes.
test('an oversized frame closes the connection instead of being buffered', async (t) => {
  const relay = await relayOn(t, {});
  const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
  const code = new Promise((res) => ws.once('close', (c) => res(c)));
  ws.send(Buffer.alloc(200 * 1024, 1));
  assert.equal(await code, 1009);
});

// Before: anything that reached a relay UDP port was passed to the page, from
// any address on the internet.
test('only datagrams from a peer the connection sent to are passed on', async (t) => {
  const server = await echoServer(4582);
  t.after(() => server.close());
  const relay = await relayOn(t, {});
  const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
  const frames = collect(ws);
  ws.send(bind(1));
  while (!frames.some((f) => f.type === TYPE.BOUND)) await sleep(5);
  const relayPort = frames.find((f) => f.type === TYPE.BOUND).port;
  const stranger = dgram.createSocket('udp4');
  t.after(() => stranger.close());
  await new Promise((r) => stranger.bind(0, '127.0.0.1', r));
  stranger.send('spoof', relayPort, '127.0.0.1');
  await sleep(50);
  ws.send(data(1, '127.0.0.1', 4582));
  await sleep(100);
  const got = frames.filter((f) => f.type === TYPE.DATA).map((f) => f.payload.toString());
  assert.deepEqual(got, ['pong:ping']);
  ws.close();
});

// Before: every bad frame was one log line, so a client could fill the disk.
test('client-caused log lines are rate limited', async (t) => {
  const lines = [];
  const relay = await relayOn(t, { log: (m) => lines.push(m) });
  const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
  for (let i = 0; i < 2000; i++) ws.send(Buffer.from([9, 9]));
  await sleep(200);
  assert.ok(lines.length <= 60, lines.length + ' log lines');
  ws.close();
});

test('logLimiter passes a burst, then counts what it held back', () => {
  let t = 0;
  const out = [];
  const say = logLimiter((m) => out.push(m), { rate: 1, burst: 2, now: () => t });
  say('a'); say('b'); say('c'); say('d');
  assert.deepEqual(out, ['a', 'b']);
  t = 1000;
  say('e');
  assert.deepEqual(out, ['a', 'b', '(2 log lines held back)', 'e']);
});

// Before: lobby connections were not counted against the total.
test('lobby connections count against the total connection cap', async (t) => {
  const relay = await relayOn(t, { limits: { total: 1 } });
  const lobby = await attempt('ws://127.0.0.1:' + relay.port + '/lobby');
  assert.ok(lobby.ok);
  t.after(() => lobby.ws.close());
  const game = await attempt('ws://127.0.0.1:' + relay.port);
  assert.equal(game.ok, false);
  assert.equal(game.status, 503);
});

// Before: the per-IP cap counted each IPv6 address on its own, and one home
// connection has 2^64 of them.
test('the per-IP cap counts an IPv6 /64 as one client', async (t) => {
  const relay = await relayOn(t, { limits: { perIp: 1 }, clientIpHeader: 'x-ip' });
  const a = await attempt('ws://127.0.0.1:' + relay.port, { 'x-ip': '2001:db8:1:2::1' });
  assert.ok(a.ok);
  t.after(() => a.ws.close());
  const b = await attempt('ws://127.0.0.1:' + relay.port, { 'x-ip': '2001:db8:1:2::99' });
  assert.equal(b.status, 429);
  const c = await attempt('ws://127.0.0.1:' + relay.port, { 'x-ip': '2001:db8:1:3::1' });
  assert.ok(c.ok, 'another /64 is another client');
  c.ws.close();
});

// Before: with allowServers set, any name a client sent was still looked up in
// DNS first (attacker-chosen lookups from the server).
test('with allowServers, a name not on the list is refused without a DNS lookup', async (t) => {
  const asked = [];
  const lookup = (h) => { asked.push(h); return Promise.resolve('127.0.0.1'); };
  const relay = await relayOn(t, { allowServers: ['home.example:4583'], lookup });
  const { ws } = await attempt('ws://127.0.0.1:' + relay.port);
  const frames = collect(ws);
  ws.send(bind(1));
  while (!frames.some((f) => f.type === TYPE.BOUND)) await sleep(5);
  ws.send(data(1, 'attacker-chosen.example', 4583));
  await sleep(50);
  assert.ok(frames.some((f) => f.type === TYPE.ERROR && /own server/.test(f.payload.toString())));
  assert.ok(!asked.includes('attacker-chosen.example'), 'looked up: ' + asked.join(','));
  ws.close();
});

// Before: a map from the community repository was served as text/xml from the
// relay's origin, where an XHTML document could run script.
test('/resource answers carry nosniff and a sandbox CSP', async (t) => {
  const up = http.createServer((q, s) => { s.writeHead(200); s.end('<?xml version="1.0"?><Resource/>'); });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  t.after(() => up.close());
  const host = '127.0.0.1:' + up.address().port;
  const relay = await relayOn(t, { resourceHosts: [host] });
  const res = await fetch('http://127.0.0.1:' + relay.port + '/resource?url=' + encodeURIComponent('http://' + host + '/m.xml'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy') || '', /sandbox/);
  await res.text();
});

test('more reserved ranges are refused', () => {
  for (const ip of ['192.0.0.1', '192.0.2.1', '198.18.0.1', '198.19.255.1', '198.51.100.1', '203.0.113.1', '255.255.255.255']) {
    assert.match(checkDestination(ip, 4534), /not allowed/, ip);
  }
  assert.equal(checkDestination('198.20.0.1', 4534), null);
});

// Lobby room codes: a wrong code costs a try, and tries run out.
test('guessing lobby codes is rate limited per network', async (t) => {
  const relay = await relayOn(t, {});
  const ws = new WebSocket('ws://127.0.0.1:' + relay.port + '/lobby');
  await new Promise((r) => ws.once('open', r));
  t.after(() => ws.close());
  const msgs = [];
  ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
  for (let i = 0; i < 30; i++) ws.send(JSON.stringify({ t: 'join', code: 'Z' + String.fromCharCode(65 + (i % 26)) + 'QQ' }));
  await sleep(150);
  const errors = msgs.filter((m) => m.t === 'error').map((m) => m.msg);
  assert.equal(errors.length, 30);
  assert.ok(errors.filter((m) => m === 'no game with that code').length <= 10);
  assert.ok(errors.some((m) => /too many tries/.test(m)));
});

// Before: a handshake ws refused (bad version) never reached 'connection', so
// the per-IP slot it took was never given back; four of them locked that
// client out until the relay restarted.
test('a refused handshake gives its per-IP slot back', async (t) => {
  const relay = await relayOn(t, { limits: { perIp: 1 } });
  for (let i = 0; i < 3; i++) {
    const status = await new Promise((res) => {
      const req = http.request({ host: '127.0.0.1', port: relay.port, path: '/', headers: {
        Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '99', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
      req.on('response', (r) => { r.resume(); res(r.statusCode); });
      req.on('error', () => res(0));
      req.end();
    });
    assert.equal(status, 400);
  }
  await sleep(50);
  const r = await attempt('ws://127.0.0.1:' + relay.port);
  assert.ok(r.ok, 'status ' + r.status);
  r.ws.close();
});
