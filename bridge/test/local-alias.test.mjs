// Armagetron_HTML5: BRIDGE_LOCAL_ALIASES ('host:port=ip'). A relay on the same
// machine as the server it advertises sends that one name to a local address,
// without opening private destinations in general.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import { encode, decode, TYPE } from '../frame.mjs';
import { startRelay } from '../relay.mjs';

const PORT = 4537; // not 4534: relay.test.mjs and a local server use that

async function echoServer(port) {
  const sock = dgram.createSocket('udp4');
  sock.on('message', (msg, rinfo) => sock.send(Buffer.concat([Buffer.from('pong:'), msg]), rinfo.port, rinfo.address));
  await new Promise((res) => sock.bind(port, '127.0.0.1', res));
  return sock;
}
function open(url) {
  const ws = new WebSocket(url);
  ws.binaryType = 'nodebuffer';
  return new Promise((res, rej) => { ws.once('open', () => res(ws)); ws.once('error', rej); });
}
const next = (ws) => new Promise((res) => ws.once('message', (d) => res(decode(Buffer.from(d)))));

async function connected(t, options) {
  const relay = startRelay({ port: 0, allowPrivate: false, ...options });
  t.after(() => relay.close());
  await relay.ready;
  const ws = await open('ws://127.0.0.1:' + relay.port);
  t.after(() => ws.close());
  ws.send(encode({ type: TYPE.BIND, handle: 1, port: 0, addr: '' }));
  assert.equal((await next(ws)).type, TYPE.BOUND);
  return ws;
}

test('an aliased name reaches a loopback server and the reply carries the name', async (t) => {
  const server = await echoServer(PORT);
  t.after(() => server.close());
  const ws = await connected(t, { localAliases: ['Game.Example:' + PORT + '=127.0.0.1'] });
  ws.send(encode({ type: TYPE.DATA, handle: 1, port: PORT, addr: 'game.example', payload: Buffer.from('ping') }));
  const f = await next(ws);
  assert.equal(f.type, TYPE.DATA);
  assert.equal(f.addr, 'game.example', 'replies must carry the name the client used');
  assert.equal(f.port, PORT);
  assert.equal(f.payload.toString(), 'pong:ping');
});

test('the alias opens only that name and port: loopback itself is still refused', async (t) => {
  const ws = await connected(t, { localAliases: ['game.example:' + PORT + '=127.0.0.1'] });
  ws.send(encode({ type: TYPE.DATA, handle: 1, port: PORT, addr: '127.0.0.1', payload: Buffer.from('ping') }));
  const f = await next(ws);
  assert.equal(f.type, TYPE.ERROR);
  assert.match(f.payload.toString(), /not allowed/);
});

test('a malformed alias is ignored, not trusted', async (t) => {
  const logged = [];
  const ws = await connected(t, { localAliases: ['game.example=127.0.0.1'], log: (m) => logged.push(m),
                                  lookup: () => Promise.resolve('127.0.0.1') });
  ws.send(encode({ type: TYPE.DATA, handle: 1, port: PORT, addr: 'game.example', payload: Buffer.from('ping') }));
  const f = await next(ws);
  assert.equal(f.type, TYPE.ERROR, 'without a valid alias the name resolves to loopback and is refused');
  assert.ok(logged.some((m) => /ignoring local alias/.test(m)));
});
