// Armagetron_HTML5: BRIDGE_ALLOW_SERVERS ('host:port,...'). A public relay carries
// players to its own server(s) only, so a ban of the relay's address by some other
// server cannot lock out everyone who uses the relay.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import { encode, decode, TYPE } from '../frame.mjs';
import { startRelay } from '../relay.mjs';

const PORT = 4538; // not 4534 or 4537: other tests use those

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
  const relay = startRelay({ port: 0, allowPrivate: true, ...options });
  t.after(() => relay.close());
  await relay.ready;
  const ws = await open('ws://127.0.0.1:' + relay.port);
  t.after(() => ws.close());
  ws.send(encode({ type: TYPE.BIND, handle: 1, port: 0, addr: '' }));
  assert.equal((await next(ws)).type, TYPE.BOUND);
  return ws;
}
const ping = (ws, addr, port) => ws.send(encode({ type: TYPE.DATA, handle: 1, port, addr, payload: Buffer.from('ping') }));

test('the allowed server is reached, by name or by its address', async (t) => {
  const server = await echoServer(PORT);
  t.after(() => server.close());
  const lookup = (h) => (h === 'home.example' || h === '127.0.0.1' ? Promise.resolve('127.0.0.1') : Promise.reject(new Error('no')));
  const ws = await connected(t, { allowServers: ['Home.Example:' + PORT], lookup });
  ping(ws, 'home.example', PORT);
  let f = await next(ws);
  assert.equal(f.type, TYPE.DATA, f.payload.toString());
  assert.equal(f.payload.toString(), 'pong:ping');
  ping(ws, '127.0.0.1', PORT);
  f = await next(ws);
  assert.equal(f.type, TYPE.DATA, 'the address the name resolves to counts too');
});

test('any other server or port is refused', async (t) => {
  const lookup = (h) => Promise.resolve(h === 'home.example' ? '127.0.0.1' : '127.0.0.2');
  const ws = await connected(t, { allowServers: ['home.example:' + PORT], lookup });
  ping(ws, 'other.example', PORT);
  let f = await next(ws);
  assert.equal(f.type, TYPE.ERROR);
  assert.match(f.payload.toString(), /only carries players to its own server/);
  ping(ws, 'home.example', PORT + 1);
  f = await next(ws);
  assert.equal(f.type, TYPE.ERROR, 'the right host on another port is refused');
});

test('an aliased name still has to be on the list', async (t) => {
  const ws = await connected(t, { allowPrivate: false, allowServers: ['home.example:' + PORT],
                                  localAliases: ['other.example:' + PORT + '=127.0.0.1'],
                                  lookup: () => Promise.resolve('127.0.0.1') });
  ping(ws, 'other.example', PORT);
  const f = await next(ws);
  assert.equal(f.type, TYPE.ERROR);
});
