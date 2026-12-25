// The local-game lobby (lobby.mjs) through a real relay and real WebSockets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startRelay } from '../relay.mjs';
import { networkOf } from '../lobby.mjs';

const open = (url, headers = {}) => new Promise((res, rej) => {
  const ws = new WebSocket(url, { headers });
  ws.inbox = [];
  ws.waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    const w = ws.waiters.findIndex((x) => x.t === m.t);
    if (w >= 0) { const [x] = ws.waiters.splice(w, 1); clearTimeout(x.timer); x.res(m); } else ws.inbox.push(m);
  });
  ws.once('open', () => res(ws));
  ws.once('unexpected-response', (_q, r) => rej(Object.assign(new Error('refused'), { status: r.statusCode })));
  ws.once('error', rej);
});
const next = (ws, t, ms = 2000) => {
  const i = ws.inbox.findIndex((m) => m.t === t);
  if (i >= 0) return Promise.resolve(ws.inbox.splice(i, 1)[0]);
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('no ' + t + ' within ' + ms + ' ms')), ms);
    ws.waiters.push({ t, res, timer });
  });
};
const say = (ws, m) => ws.send(JSON.stringify(m));

test('networks: IPv4 by address, IPv6 by /64', () => {
  assert.equal(networkOf('203.0.113.7'), 'v4:203.0.113.7');
  assert.equal(networkOf('::ffff:203.0.113.7'), 'v4:203.0.113.7');
  assert.equal(networkOf('2001:db8:1:2::5'), networkOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd'));
  assert.notEqual(networkOf('2001:db8:1:2::5'), networkOf('2001:db8:1:3::5'));
});

test('host, list, join, signal both ways, and the host leaving', async () => {
  const relay = startRelay({ port: 0, log: () => {} });
  await relay.ready;
  const url = 'ws://127.0.0.1:' + relay.port + '/lobby';
  try {
    const host = await open(url);
    say(host, { t: 'host', name: 'Grid\nparty' });
    const { code } = await next(host, 'hosted');
    assert.match(code, /^[A-HJ-NP-Z]{4}$/);

    const guest = await open(url);
    say(guest, { t: 'list' });
    const { list } = await next(guest, 'lobbies');
    assert.deepEqual(list, [{ code, name: 'Gridparty', players: 1 }]);

    say(guest, { t: 'join', code: code.toLowerCase() });
    assert.equal((await next(guest, 'joined')).code, code);
    const { id } = await next(host, 'peer');

    say(guest, { t: 'signal', to: 'host', data: { offer: 'o' } });
    const s1 = await next(host, 'signal');
    assert.equal(s1.from, id);
    assert.deepEqual(s1.data, { offer: 'o' });
    say(host, { t: 'signal', to: id, data: { answer: 'a' } });
    assert.deepEqual((await next(guest, 'signal')).data, { answer: 'a' });

    say(host, { t: 'players', n: 2 });
    await new Promise((r) => setTimeout(r, 50));
    say(guest, { t: 'list' });
    assert.equal((await next(guest, 'lobbies')).list[0].players, 2);

    say(guest, { t: 'join', code: 'ZZZZ' });
    assert.equal((await next(guest, 'error')).msg, 'already in a lobby');

    host.close();
    await next(guest, 'closed');
    const other = await open(url);
    say(other, { t: 'list' });
    assert.deepEqual((await next(other, 'lobbies')).list, []);
    say(other, { t: 'join', code });
    assert.equal((await next(other, 'error')).msg, 'no game with that code');
    guest.close(); other.close();
  } finally {
    relay.close();
  }
});

test('the lobby is admitted like the relay: Origin allowlist', async () => {
  const relay = startRelay({ port: 0, host: '127.0.0.1', origins: ['https://armagetron.example'], log: () => {} });
  await relay.ready;
  const url = 'ws://127.0.0.1:' + relay.port + '/lobby';
  try {
    await assert.rejects(open(url, { origin: 'https://evil.example' }), (e) => e.status === 403);
    const ok = await open(url, { origin: 'https://armagetron.example' });
    ok.close();
  } finally {
    relay.close();
  }
});
