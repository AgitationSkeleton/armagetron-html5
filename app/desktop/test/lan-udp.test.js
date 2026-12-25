// The desktop app's local UDP games (lan-udp.js), on loopback.
const test = require('node:test');
const assert = require('node:assert/strict');
const { LanUdp } = require('../lan-udp.js');

const recorder = () => {
  const events = [];
  const waiters = [];
  const emit = (ev, a, b) => {
    const i = waiters.findIndex((w) => w.ev === ev);
    if (i >= 0) { const [w] = waiters.splice(i, 1); clearTimeout(w.t); w.res([a, b]); } else events.push([ev, a, b]);
  };
  emit.next = (ev, ms = 3000) => {
    const i = events.findIndex((e) => e[0] === ev);
    if (i >= 0) { const [e] = events.splice(i, 1); return Promise.resolve([e[1], e[2]]); }
    return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no ' + ev)), ms); waiters.push({ ev, res, t }); });
  };
  return emit;
};

test('host, find it, join, datagrams both ways', async () => {
  const opts = { gamePort: 45934, discoveryPort: 45939, scanTargets: ['127.0.0.1'] };
  const h = recorder(), j = recorder();
  const host = new LanUdp(h, opts), guest = new LanUdp(j, opts);
  try {
    await host.host("Vio's game");
    const [port] = await h.next('listening');
    assert.equal(port, '45934');
    host.players(3);

    guest.scan();
    const [found] = await j.next('found');
    assert.deepEqual(JSON.parse(found), { ip: '127.0.0.1', port: 45934, name: "Vio's game", players: 3 });
    await j.next('scandone');

    await guest.join();
    await j.next('ready');
    guest.send('127.0.0.1', 45934, Buffer.from('hello').toString('base64'));
    const [from, data] = await h.next('data');
    assert.equal(Buffer.from(data, 'base64').toString(), 'hello');
    const [ip, p] = from.split(':');
    host.send(ip, p, Buffer.from('back').toString('base64'));
    const [, reply] = await j.next('data');
    assert.equal(Buffer.from(reply, 'base64').toString(), 'back');

    // refused: not an IPv4 address, or no port
    guest.send('example.com', 45934, 'eA==');
    guest.send('127.0.0.1', 0, 'eA==');
  } finally {
    host.stop(); guest.stop();
  }
});
