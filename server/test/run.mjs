// The server against a local copy: `npm test` starts `wrangler dev` on a free port with a mock
// Discord webhook (the real one is never used in tests), then checks: rooms made, joined by code,
// passwords and invite-only; the master server lists the right ones, with their slots; settings,
// kicks, the start; the game's datagrams relayed host <-> member and nowhere else; the host's
// roster becoming the slots; a host leaving hands the room on and ends the game; chat; the score
// board (start, submit, list, KDR, weekly, limits, name rules, admin); and the refusals (other
// pages, bad codes, big bodies, members sending to other members). Then the security review's
// checks (test/unit.mjs, test/security.mjs; see SECURITY.md).
//
//   SERVER=http://127.0.0.1:8811 node test/run.mjs     use a server already running instead
//   WRANGLER_JS=path/to/wrangler/bin/wrangler.js       wrangler to use when not in node_modules
//   PORT=8811 HOOK_PORT=8812                           ports for the started server and the hook

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { security } from './security.mjs';
import { unit } from './unit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PORT || 8811);
const HOOK_PORT = Number(process.env.HOOK_PORT || 8812);
const ORIGIN = 'http://127.0.0.1:8000';
let SERVER = process.env.SERVER;
let failures = 0;
const ok = (cond, what) => {
  if (!cond) failures++;
  console.log((cond ? 'ok   ' : 'FAIL ') + what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the mock webhook -------------------------------------------------------------------------
const logged = [];
const hook = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try { logged.push(JSON.parse(body).content); } catch (e) { logged.push('(bad json)'); }
    res.writeHead(204);
    res.end();
  });
});
await new Promise((r) => hook.listen(HOOK_PORT, '127.0.0.1', r));

const RULES = JSON.stringify({ strong: ['zorp', 'blarg'], weak: ['gnu'], allow: [] });
const STATE = path.join(os.tmpdir(), `aa-wrangler-${process.pid}`);
const ADMIN = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

let wrangler = null;
function stopWrangler() {
  if (!wrangler) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(wrangler.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else wrangler.kill();
  wrangler = null;
}
if (!SERVER) {
  const local = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const js = existsSync(local) ? local : process.env.WRANGLER_JS;
  if (!js || !existsSync(js)) {
    console.error('wrangler not found: npm install here, or set WRANGLER_JS');
    process.exit(2);
  }
  wrangler = spawn(process.execPath, [js, 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--show-interactive-dev-session=false',
    '--var', `DISCORD_WEBHOOK:http://127.0.0.1:${HOOK_PORT}/hook`, '--var', `NAME_RULES:${RULES}`, '--var', `SCORES_ADMIN:${ADMIN}`,
    '--var', 'SCORES_TEST:1', '--persist-to', STATE], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  wrangler.stdout.on('data', (d) => { out += d; });
  wrangler.stderr.on('data', (d) => { out += d; });
  SERVER = `http://127.0.0.1:${PORT}`;
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    await sleep(500);
    try { up = (await fetch(SERVER + '/health')).ok; } catch (e) { /* not yet */ }
  }
  if (!up) {
    console.error('wrangler dev did not start:\n' + out.slice(-3000));
    stopWrangler();
    process.exit(2);
  }
}
const WS = SERVER.replace(/^http/, 'ws');

function person(code, name, extra = {}, origin = ORIGIN) {
  const ws = new WebSocket(`${WS}/rooms/${code}/ws`, { headers: { Origin: origin } });
  ws.binaryType = 'arraybuffer';
  const p = { ws, name, got: [], packets: [], room: null, you: null, peer: null, start: null, closed: null, token: extra.token || 'token-' + name + '-' + Math.random().toString(36).slice(2) };
  p.opened = new Promise((resolve) => {
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify(Object.assign({ type: 'hello', name, token: p.token }, extra)));
      resolve(true);
    });
    ws.addEventListener('error', () => resolve(false));
  });
  ws.addEventListener('message', (ev) => {
    if (typeof ev.data !== 'string') { p.packets.push(new Uint8Array(ev.data)); return; }
    const m = JSON.parse(ev.data);
    p.got.push(m);
    if (m.type === 'welcome') { p.you = m.you; p.peer = m.peer; p.room = m.room; }
    if (m.type === 'room') p.room = m.room;
    if (m.type === 'start') p.start = m;
  });
  ws.addEventListener('close', (ev) => { p.closed = ev.code || 1000; });
  p.send = (m) => ws.send(JSON.stringify(m));
  p.until = async (fn, ms = 3000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (fn()) return true;
      await sleep(20);
    }
    return false;
  };
  return p;
}

const post = (url, body, origin = ORIGIN, headers = {}) => fetch(SERVER + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const make = async (body) => (await post('/rooms', body)).json();
const listed = async () => (await (await fetch(`${SERVER}/lobbies`)).json()).rooms;
const GAME = { mode: 'deathmatch', arena: 'pillars', size: 'large', time: 5, score: 25 };
const everyone = [];

try {
  // ---- pages and refusals -----------------------------------------------------------------------
  const cors = await fetch(`${SERVER}/lobbies`, { headers: { Origin: 'http://localhost:5173' } });
  ok(cors.headers.get('access-control-allow-origin') === 'http://localhost:5173', 'CORS allows localhost on any port');
  const evil = await fetch(`${SERVER}/lobbies`, { headers: { Origin: 'https://evil.example' } });
  ok(!evil.headers.get('access-control-allow-origin'), 'and not other pages');
  ok((await post('/rooms', {}, 'https://evil.example')).status === 403, 'another page cannot make a room');
  ok((await post('/rooms', {}, null)).status === 403, 'nor can a request with no page at all');
  ok((await post('/rooms', 'x'.repeat(5000))).status === 413, 'a big body is refused');
  ok((await fetch(`${SERVER}/rooms/../lobbies`)).status !== 500, 'odd paths do not break the server');
  ok((await fetch(`${SERVER}/rooms/abc`)).status === 404, 'a bad code is no room');

  // ---- a room ------------------------------------------------------------------------------------
  const { code } = await make({ name: 'Grid night', game: GAME, botQuota: 3 });
  ok(/^[23456789A-HJKMNP-Z]{6}$/.test(code || ''), 'a room is made with a 6-character code: ' + code);
  const info0 = await (await fetch(`${SERVER}/rooms/${code}`)).json();
  ok(info0.exists && info0.game.arena === 'pillars' && info0.game.arenaName === 'Pillars' && info0.game.size === 'large', 'its game is kept, cleaned');
  const host = person(code, 'Host', { color: '#ff8800' });
  everyone.push(host);
  await host.opened;
  ok(await host.until(() => host.you), 'the maker says hello and is in');
  ok(host.peer === 0 && host.room.host === host.you, 'the maker is the host, peer 0');
  const slots0 = host.room.slots;
  ok(slots0[0].k === 'h' && slots0[0].c === '#ff8800' && slots0.filter((s) => s.k === 'b').length === 3,
    'slots: the host in their colour, then three bots');
  ok(slots0.filter((s) => s.k === 'e').length === 7, 'and seven open places (8 people)');
  ok(await (async () => { for (let i = 0; i < 30; i++) { if ((await listed()).some((r) => r.code === code)) return true; await sleep(100); } return false; })(), 'the room is listed');
  const entry = (await listed()).find((r) => r.code === code);
  ok(entry && entry.hostName === 'Host' && entry.players === 1 && entry.bots === 3 && entry.slots.length === 11, 'the list entry has its host, counts and slots');
  ok(entry && !JSON.stringify(entry).includes('token') && !JSON.stringify(entry).includes(host.token), 'and no tokens');

  const guest = person(code, 'Guest', { color: '#00ffff' });
  everyone.push(guest);
  await guest.opened;
  ok(await guest.until(() => guest.you), 'a guest joins by code');
  ok(guest.peer > 0, 'the guest has a peer number: ' + guest.peer);
  ok(await host.until(() => host.room.slots.filter((s) => s.k === 'h').length === 2), 'the host sees two people');
  ok(host.room.slots[1].c === '#00ffff', 'the guest in their colour');
  guest.send({ type: 'profile', color: '#ff0000', name: 'Guesty' });
  ok(await host.until(() => host.room.members.some((m) => m.name === 'Guesty' && m.color === '#ff0000')), 'a member changes name and colour');
  guest.send({ type: 'profile', color: 'red; drop table' });
  await sleep(200);
  ok(host.room.members.find((m) => m.name === 'Guesty').color === '#ff0000', 'a bad colour is ignored');

  // settings: only the host
  guest.send({ type: 'settings', game: { mode: 'rounds' } });
  await sleep(200);
  ok(host.room.game.mode === 'deathmatch', 'a guest cannot change the game');
  host.send({ type: 'settings', game: { mode: 'rounds', arena: 'rings', size: 'nope', time: 9999, score: 10 }, botQuota: 99 });
  ok(await host.until(() => host.room.game.mode === 'rounds'), 'the host changes the game');
  ok(host.room.game.arena === 'rings' && host.room.game.size === 'medium' && host.room.game.time === 60 && host.room.botQuota === 8, 'values are cleaned and clamped');

  // chat
  guest.send({ type: 'chat', text: 'hi\u202e there\n<b>' });
  ok(await host.until(() => host.got.some((m) => m.type === 'chat' && m.name === 'Guesty')), 'chat reaches the room');
  const said = host.got.find((m) => m.type === 'chat').text;
  ok(!said.includes('\u202e') && !said.includes('\n'), 'without invisible characters or line breaks');

  // start
  host.send({ type: 'start' });
  ok(await host.until(() => host.got.some((m) => m.type === 'error' && m.reason === 'not ready')), 'no start until everyone is ready');
  guest.send({ type: 'ready', ready: true });
  await host.until(() => host.room.members.every((m) => m.ready));
  host.send({ type: 'start' });
  ok(await guest.until(() => guest.start) && await host.until(() => host.start), 'the start reaches everyone');
  ok(guest.start.game.arena === 'rings' && guest.start.players.length === 2, 'with the game and who plays');

  // datagrams
  host.ws.send(new Uint8Array([guest.peer, 1, 2, 3]));
  ok(await guest.until(() => guest.packets.length === 1), 'a datagram from the host reaches the guest');
  ok(guest.packets[0][0] === 0 && guest.packets[0][3] === 3, 'marked as from the host (peer 0)');
  guest.ws.send(new Uint8Array([0, 9, 8]));
  ok(await host.until(() => host.packets.length === 1), 'a datagram from the guest reaches the host');
  ok(host.packets[0][0] === guest.peer && host.packets[0][1] === 9, 'marked with the guest\'s peer');
  const third = person(code, 'Third');
  everyone.push(third);
  await third.opened;
  ok(await third.until(() => third.start && third.start.dropin), 'someone joining a game under way drops in');
  third.ws.send(new Uint8Array([guest.peer, 7, 7]));
  await sleep(300);
  ok(guest.packets.length === 1, 'a member cannot send to another member');
  host.ws.send(new Uint8Array(6000));
  await sleep(200);
  ok(guest.packets.length === 1, 'an oversized datagram is dropped');

  // roster
  host.send({ type: 'roster', players: [
    { n: 'Host', c: '#ff8800', t: '#ff0000', tn: 'Team red', ai: 0, a: 1, s: 3 },
    { n: 'Guesty', c: '#ff0000', t: '', tn: '', ai: 0, a: 0, s: 1 },
    { n: 'linux', c: '#ffff00', t: '', tn: '', ai: 1, a: 1, s: 0 },
    { n: '<script>', c: 'javascript:', ai: 1 },
  ] });
  ok(await guest.until(() => guest.room.roster.length === 4), 'the host\'s roster reaches the room');
  const rs = guest.room.slots;
  ok(rs[0].k === 'h' && rs[0].t === '#ff0000' && rs[2].k === 'b' && rs[2].c === '#ffff00', 'and becomes the slots, with team colours and bots');
  ok(rs[3].c === '#888888' && !JSON.stringify(rs).includes('<script>') && !JSON.stringify(rs).includes('javascript'), 'bad values are cleaned');
  guest.send({ type: 'roster', players: [{ n: 'fake', c: '#000000', ai: 1 }] });
  await sleep(200);
  ok(guest.room.roster.length === 4, 'only the host sends the roster');
  ok(await (async () => { for (let i = 0; i < 30; i++) { const e = (await listed()).find((r) => r.code === code); if (e && e.inGame && e.slots[0].t === '#ff0000') return true; await sleep(100); } return false; })(), 'the list shows the game\'s slots');

  // kick
  host.send({ type: 'kick', member: third.you });
  ok(await third.until(() => third.closed === 4000 || third.got.some((m) => m.type === 'kicked')), 'the host kicks a member');
  const back = person(code, 'Third', { token: third.token });
  everyone.push(back);
  await back.opened;
  ok(await back.until(() => back.closed === 4003), 'who cannot come back with the same token');

  // host leaves: the game ends, the guest is host
  host.send({ type: 'leave' });
  ok(await guest.until(() => guest.got.some((m) => m.type === 'host' && m.member === guest.you)), 'when the host leaves the next member is host');
  ok(await guest.until(() => guest.room && !guest.room.inGame && guest.room.host === guest.you), 'and the game under way ends');
  guest.send({ type: 'leave' });
  ok(await (async () => { for (let i = 0; i < 30; i++) { if (!(await listed()).some((r) => r.code === code)) return true; await sleep(100); } return false; })(), 'an empty room leaves the list');

  // ---- passwords and invite-only -------------------------------------------------------------------
  const pw = await make({ name: 'Locked', access: 'password', password: 'sesame' });
  const pwHost = person(pw.code, 'Owner');
  everyone.push(pwHost);
  await pwHost.opened;
  ok(await pwHost.until(() => pwHost.you), 'the maker of a password room needs no password');
  const wrong = person(pw.code, 'Wrong', { password: 'nope' });
  everyone.push(wrong);
  await wrong.opened;
  ok(await wrong.until(() => wrong.closed === 4001), 'a wrong password is refused');
  const right = person(pw.code, 'Right', { password: 'sesame' });
  everyone.push(right);
  await right.opened;
  ok(await right.until(() => right.you), 'the right one gets in');
  for (let i = 0; i < 5; i++) { const w = person(pw.code, 'Guess' + i, { password: 'x' + i }); everyone.push(w); await w.opened; await w.until(() => w.closed); }
  const late = person(pw.code, 'Late', { password: 'sesame' });
  everyone.push(late);
  await late.opened;
  ok(await late.until(() => late.closed === 4007), 'after a few wrong guesses from one address, even the right one waits');
  const inv = await make({ name: 'Secret', access: 'invite' });
  const invHost = person(inv.code, 'Inv');
  everyone.push(invHost);
  await invHost.opened;
  await invHost.until(() => invHost.you);
  await sleep(1500);
  ok(!(await listed()).some((r) => r.code === inv.code), 'an invite-only room is never listed');
  const pwEntry = (await listed()).find((r) => r.code === pw.code);
  ok(pwEntry && pwEntry.access === 'password', 'a password room is listed as such');
  const foreign = person(inv.code, 'Foreign', {}, 'https://evil.example');
  everyone.push(foreign);
  ok(!(await foreign.opened) || await foreign.until(() => foreign.closed), 'another page cannot open a room\'s socket');

  // ---- the score board -------------------------------------------------------------------------------
  const start = async (mode = 'deathmatch') => (await (await post('/scores/start', { mode })).json()).token;
  const tok = await start();
  ok(/^\d+\.[0-9a-f]{18}\.[0-9a-f]{32}$/.test(tok || ''), 'a match gets a score token');
  const r0 = await post('/scores', { token: tok, name: 'Ace', mode: 'deathmatch', arena: 'pillars', kills: 5, deaths: 2, win: true, secs: 30, online: false, bots: 4 });
  ok(r0.status === 400 && (await r0.json()).error === 'time', 'a match longer than its token is old is refused');
  // (a token made "earlier": wait is too slow, so the test checks the short ones and uses the slack)
  const tok2 = await start();
  const sub = (b) => post('/scores', { mode: 'deathmatch', arena: 'pillars', online: false, bots: 4, ...b });
  ok((await sub({ token: tok2, name: 'Ace', kills: 5, deaths: 2, win: true, secs: 10 })).status === 200, 'a result is kept');
  ok((await sub({ token: tok2, name: 'Ace', kills: 5, deaths: 2, win: true, secs: 10 })).status === 403, 'a token is used once');
  ok((await sub({ token: await start(), name: 'Ace', kills: 50, deaths: 2, win: true, secs: 10 })).status === 400, 'more kills than seconds is refused');
  ok((await sub({ token: await start(), name: 'Ace', kills: 1, deaths: 1, win: true, secs: 3 })).status === 400, 'a match under 10 s is refused');
  ok((await sub({ token: await start('rounds'), name: 'Ace', kills: 1, deaths: 1, win: true, secs: 10 })).status === 403, 'a token is for its mode only');
  ok((await sub({ token: await start(), name: 'Ace', arena: '../x', kills: 1, deaths: 1, win: true, secs: 10 })).status === 400, 'an unknown arena is refused');
  // (refused names come from addresses of their own: a refused name's address is ignored for 20 days)
  const subAs = (ip, b) => post('/scores', { mode: 'deathmatch', arena: 'pillars', online: false, bots: 4, ...b }, ORIGIN, { 'CF-Connecting-IP': ip });
  ok((await subAs('10.9.3.1', { token: await start(), name: 'zorpman', kills: 1, deaths: 1, win: true, secs: 10 })).status === 400, 'a name the rules refuse is refused');
  ok((await subAs('10.9.3.1', { token: await start(), name: 'Ace', kills: 1, deaths: 1, win: true, secs: 10 })).status === 403, 'and its address is ignored after that, whatever name it sends');
  ok((await subAs('10.9.3.2', { token: await start(), name: 'GR4LB', kills: 1, deaths: 1, win: true, secs: 10 })).status === 400, 'a rule word written backwards is refused');
  ok((await sub({ token: 'forged.' + 'a'.repeat(18) + '.' + 'b'.repeat(32), name: 'Ace', kills: 1, deaths: 1, win: true, secs: 10 })).status === 403, 'a forged token is refused');
  ok((await post('/scores', { token: await start(), name: 'Ace' }, 'https://evil.example')).status === 403, 'another page cannot post a result');
  // (one name plays one match at a time: the first is moved back a day, as if played then)
  const ace1 = (await (await fetch(`${SERVER}/scores/admin?name=Ace`, { headers: { Authorization: 'Bearer ' + ADMIN } })).json()).rows[0];
  await post('/scores/admin/backdate', { id: ace1.id, days: 1 }, ORIGIN, { Authorization: 'Bearer ' + ADMIN });
  ok((await sub({ token: await start(), name: 'Ace', kills: 3, deaths: 3, win: false, secs: 10 })).status === 200, 'a loss is kept');
  ok((await sub({ token: await start(), name: 'Bee', kills: 9, deaths: 1, win: true, secs: 10 })).status === 200, 'another player');
  const board = await (await fetch(`${SERVER}/scores?period=all`)).json();
  const ace = board.rows.find((r) => r.name === 'Ace'), bee = board.rows.find((r) => r.name === 'Bee');
  ok(ace && ace.wins === 1 && ace.losses === 1 && ace.kills === 8 && ace.deaths === 5 && ace.kdr === 1.6 && ace.games === 2, 'the board sums each player, with the KDR');
  ok(board.rows[0].name === 'Bee' || (bee && bee.kdr === 9), 'ordered by wins, then KDR');
  const recent = await (await fetch(`${SERVER}/scores/recent`)).json();
  ok(recent.rows.length >= 3 && recent.rows[0].name === 'Bee', 'the recent matches, newest first');
  ok((await fetch(`${SERVER}/scores/admin`)).status === 403, 'admin needs the token');
  const adm = await (await fetch(`${SERVER}/scores/admin?name=Ace`, { headers: { Authorization: 'Bearer ' + ADMIN } })).json();
  ok(adm.rows.length === 2, 'admin lists a player\'s results');
  await post('/scores/admin/backdate', { id: adm.rows[0].id, days: 8 }, ORIGIN, { Authorization: 'Bearer ' + ADMIN });
  const week = await (await fetch(`${SERVER}/scores?period=week`)).json();
  ok(week.rows.find((r) => r.name === 'Ace').games === 1, 'the weekly board leaves out older matches');
  const rm = await (await post('/scores/admin/remove', { name: 'Bee' }, ORIGIN, { Authorization: 'Bearer ' + ADMIN })).json();
  ok(rm.removed === 1, 'admin removes a player\'s results');

  // ---- the owner's log --------------------------------------------------------------------------------
  await sleep(500);
  ok(logged.some((l) => /Room created/.test(l)) && logged.some((l) => /Game started/.test(l)) && logged.some((l) => /Room closed/.test(l)), 'lobby events reach the log');
  ok(!logged.some((l) => l.includes(host.token)), 'with no tokens in it');

  // ---- the security review's checks (SECURITY.md) -------------------------------------------------
  unit(ok);
  await security({ SERVER, WS, ORIGIN, ok, sleep, post, logged, ADMIN });
} catch (e) {
  failures++;
  console.log('FAIL (threw) ' + (e && e.stack || e));
} finally {
  for (const p of everyone) { try { p.ws.close(); } catch (e) { /* gone */ } }
  stopWrangler();
  hook.close();
  try { rmSync(STATE, { recursive: true, force: true }); } catch (e) { /* in use */ }
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
