// The split-screen menu's setup -> config lines (web/page/shell-ui.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPageModule } from './load-page-module.mjs';

const same = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);
const S = loadPageModule('web/page/shell-ui.js', 'AAShellUI', {
  location: { search: '?bridge=ws://127.0.0.1:8010', hostname: 'localhost', pathname: '/' },
  URLSearchParams, window: {},
});

test('a missing or broken setup becomes the default one', () => {
  const c = S.splitConfig({ n: 9, mode: 'x', bots: '3', time: 'soon', p: [{ keys: 'qwerty', pad: 7, color: 99, name: '\nbad\n' }] });
  assert.equal(c.n, 2);
  assert.equal(c.mode, 'deathmatch');
  assert.equal(c.bots, 3);
  assert.equal(c.time, 5);
  same(c.p.map((q) => q.keys), ['wasd', 'arrows', 'ijkl', 'numpad']);
  same(c.p.map((q) => q.pad), [1, 2, 3, 4]);
  assert.equal(c.p[0].color, 0);
  assert.equal(c.p[0].name, 'bad');
  assert.equal(c.p[3].name, 'Player 4');
  assert.equal(S.splitConfig({ p: [{ pad: 0, keys: 'none' }] }).p[0].pad, 0);
});

test('problems: shared keys or pads, and a player with no controls', () => {
  const base = S.splitConfig({});
  same(S.splitProblems(base), []);
  const shared = S.splitConfig({ n: 3, p: [{ keys: 'wasd' }, { keys: 'wasd' }, { keys: 'none', pad: 0 }] });
  const out = S.splitProblems(shared);
  assert.ok(out.some((s) => /both use WASD/.test(s)), out.join('|'));
  assert.ok(out.some((s) => /Player 3 has no controls/.test(s)), out.join('|'));
  const pads = S.splitConfig({ p: [{ pad: 2 }, { pad: 2 }] });
  assert.ok(S.splitProblems(pads).some((s) => /gamepad 2/.test(s)));
  // a player beyond the count does not count
  same(S.splitProblems(S.splitConfig({ n: 2, p: [{}, {}, { keys: 'wasd' }] })), []);
});

test('keys: each layout drives its player, a layout nobody picked drives nobody', () => {
  const c = S.splitConfig({ n: 2, p: [{ keys: 'arrows', pad: 0 }, { keys: 'numpad', pad: 1 }] });
  const L = S.splitLines(c);
  assert.ok(L.includes('VIEWPORT_CONF 2'));
  assert.ok(L.includes('KEYBOARD 276 PLAYER_BIND CYCLE_TURN_LEFT 1'));
  assert.ok(L.includes('KEYBOARD 260 PLAYER_BIND CYCLE_TURN_LEFT 2'));
  assert.ok(L.includes('KEYBOARD 97 PLAYER_BIND NONE 1'));
  assert.ok(L.includes('KEYBOARD 106 PLAYER_BIND NONE 1'));
  assert.ok(L.includes('KEYBOARD 32 PLAYER_BIND NONE 1'));           // stock: Space brakes player 2
  assert.ok(L.includes('PLAYER_2 Player 2'));
  const keys = L.filter((l) => l.startsWith('KEYBOARD')).map((l) => l.split(' ')[1]);
  assert.equal(new Set(keys).size, keys.length);
  same(S.splitPadMap(c), [1, -1, -1, -1]);
  assert.ok(S.splitLines(S.splitConfig({ n: 4 })).includes('VIEWPORT_CONF 5'));
});

test('match lines follow the mode, limits and teams', () => {
  const dm = S.splitMatchLines(S.splitConfig({ bots: 4, time: 0, kills: 10 }));
  for (const l of ['SP_GAME_TYPE 0', 'SP_NUM_AIS 4', 'SP_LIMIT_TIME 100000', 'SP_LIMIT_SCORE 10', 'RESPAWN_TIME 2', 'SP_TEAM_MAX_PLAYERS 1']) {
    assert.ok(dm.includes(l), l);
  }
  const rounds = S.splitMatchLines(S.splitConfig({ mode: 'rounds', rounds: 20, teams: 'coop', bots: 0 }));
  for (const l of ['SP_GAME_TYPE 1', 'SP_NUM_AIS 0', 'SP_LIMIT_ROUNDS 20', 'RESPAWN_TIME -1', 'SP_TEAM_MAX_PLAYERS 4']) {
    assert.ok(rounds.includes(l), l);
  }
});

test('touch: a player\'s controls, never a shared-keys problem; facing turns player 2', () => {
  const T = loadPageModule('web/page/touch-seats.js', 'AATouchSeats');
  const S2 = loadPageModule('web/page/shell-ui.js', 'AAShellUI', {
    location: { search: '?bridge=ws://127.0.0.1:8010', hostname: 'localhost', pathname: '/' },
    URLSearchParams, window: {}, AATouchSeats: T,
  });
  const c = S2.splitConfig({ n: 2, seats: 'facing', orient: 'portrait', p: [{ keys: 'touch', pad: 0 }, { keys: 'touch', pad: 0 }] });
  same(c.p.slice(0, 2).map((q) => q.keys), ['touch', 'touch']);
  same(S2.splitProblems(c), []);
  const L = S2.splitLines(c);
  for (const l of ['VIEWPORT_CONF 1', 'WEB_VIEWPORT_TURN 2', 'WEB_VIEWPORT_SWAP 1']) assert.ok(L.includes(l), l);
  // the same way round: nothing turned
  const L2 = S2.splitLines(S2.splitConfig({ n: 2, seats: 'same', orient: 'landscape', p: [{ keys: 'touch' }, { keys: 'wasd' }] }));
  for (const l of ['VIEWPORT_CONF 2', 'WEB_VIEWPORT_TURN 0', 'WEB_VIEWPORT_SWAP 0']) assert.ok(L2.includes(l), l);
  // keyboard players only: the seats and orientation do not count
  const L3 = S2.splitLines(S2.splitConfig({ n: 2, seats: 'facing', orient: 'portrait', p: [{ keys: 'wasd' }, { keys: 'arrows' }] }));
  assert.ok(L3.includes('WEB_VIEWPORT_TURN 0'));
  assert.equal(S2.splitConfig({ seats: 'sideways', orient: 'diagonal' }).seats, 'facing');
});

test('two views: side by side or top and bottom; touch Portrait stacks whatever Two views says', () => {
  const T = loadPageModule('web/page/touch-seats.js', 'AATouchSeats');
  const S2 = loadPageModule('web/page/shell-ui.js', 'AAShellUI', {
    location: { search: '?bridge=ws://127.0.0.1:8010', hostname: 'localhost', pathname: '/' },
    URLSearchParams, window: {}, AATouchSeats: T,
  });
  assert.equal(S2.splitConfig({}).side, 'side');
  assert.ok(S2.splitLines(S2.splitConfig({ n: 2, side: 'stack', p: [{ keys: 'wasd' }, { keys: 'arrows' }] })).includes('VIEWPORT_CONF 1'));
  assert.ok(S2.splitLines(S2.splitConfig({ n: 2, side: 'side', p: [{ keys: 'wasd' }, { keys: 'arrows' }] })).includes('VIEWPORT_CONF 2'));
  const up = S2.splitLines(S2.splitConfig({ n: 2, side: 'side', orient: 'portrait', seats: 'same', p: [{ keys: 'touch' }, { keys: 'touch' }] }));
  assert.ok(up.includes('VIEWPORT_CONF 1'));
  const land = S2.splitLines(S2.splitConfig({ n: 2, side: 'stack', orient: 'landscape', seats: 'same', p: [{ keys: 'touch' }, { keys: 'touch' }] }));
  assert.ok(land.includes('VIEWPORT_CONF 1'), 'Landscape: as Two views says');
});
