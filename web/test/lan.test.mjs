// Local games: web/page/lan.js and the hosted match lines in web/page/shell-ui.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPageModule } from './load-page-module.mjs';

const L = loadPageModule('web/page/lan.js', 'AALan', { window: {}, URL });
const S = loadPageModule('web/page/shell-ui.js', 'AAShellUI', {
  location: { search: '?bridge=ws://127.0.0.1:8010', hostname: 'localhost', pathname: '/' },
  URLSearchParams, window: {},
});

test('the lobby sits next to the relay, token path kept', () => {
  assert.equal(L.lobbyUrl('wss://armarelay.viosarcade.xyz'), 'wss://armarelay.viosarcade.xyz/lobby');
  assert.equal(L.lobbyUrl('ws://127.0.0.1:8010/'), 'ws://127.0.0.1:8010/lobby');
  assert.equal(L.lobbyUrl('wss://relay.example/secret-token-123456'), 'wss://relay.example/secret-token-123456/lobby');
  assert.equal(L.lobbyUrl(''), null);
  assert.equal(L.lobbyUrl('https://x'), null);
});

test('no local game until one is set up: the bridge keeps using the relay', () => {
  assert.equal(L.active(), false);
  assert.equal(L.send(1, 'p2p-host', 4534, new Uint8Array(4)), false);
  assert.equal(L.HOST, 'p2p-host:4534');
});

test('a hosted match uses the multiplayer settings and never tells the master server', () => {
  const dm = S.lanMatchLines('deathmatch', 3, "Vio's\ngame");
  for (const l of ['TALK_TO_MASTER 0', 'GAME_TYPE 0', 'NUM_AIS 3', 'RESPAWN_TIME 2', "SERVER_NAME Vio's game"]) {
    assert.ok(dm.includes(l), l);
  }
  assert.ok(!dm.some((l) => l.startsWith('SP_')));
  const r = S.lanMatchLines('rounds', 99, '');
  for (const l of ['GAME_TYPE 1', 'NUM_AIS 2', 'RESPAWN_TIME -1', 'LIMIT_ROUNDS 10']) assert.ok(r.includes(l), l);
  assert.ok(!r.some((l) => l.startsWith('SERVER_NAME')));
});
