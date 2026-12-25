// web/page/gamepad.js (pad -> action bits, hat D-pads, resting axes) and the
// split-screen key layouts in web/page/shell-ui.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPageModule } from './load-page-module.mjs';

const P = loadPageModule('web/page/gamepad.js', 'AAGamepad');
const S = loadPageModule('web/page/shell-ui.js', 'AAShellUI', {
  location: { search: '?bridge=ws://127.0.0.1:8010', hostname: 'localhost', pathname: '/' },
  URLSearchParams, window: {},
});

const pad = (o = {}) => {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: !!(o.down || []).includes(i), value: (o.down || []).includes(i) ? 1 : 0 }));
  if (o.rt) buttons[7] = { pressed: false, value: o.rt };
  return { mapping: o.mapping === undefined ? 'standard' : o.mapping, buttons, axes: o.axes || [0, 0, 0, 0] };
};

test('standard pad: turns, brake, glances, camera buttons', () => {
  const B = P.BIT;
  assert.equal(P.gameBits(pad(), 0), 0);
  assert.equal(P.gameBits(pad({ down: [14] }), 0), B.left);
  assert.equal(P.gameBits(pad({ down: [5] }), 0), B.right);
  assert.equal(P.gameBits(pad({ axes: [-0.9, 0, 0, 0] }), 0), B.left);
  assert.equal(P.gameBits(pad({ down: [0] }), 0), B.brake);
  assert.equal(P.gameBits(pad({ rt: 0.8 }), 0), B.brake);
  assert.equal(P.gameBits(pad({ axes: [0, 0, 0.9, 0] }), 0), B.glanceRight);
  assert.equal(P.gameBits(pad({ down: [1] }), 0), B.glanceBack);
  assert.equal(P.gameBits(pad({ down: [2] }), 0), B.firstPerson);
  assert.equal(P.gameBits(pad({ down: [11] }), 0), B.firstPerson);
  assert.equal(P.gameBits(pad({ down: [3] }), 0), B.switchView);
});

test('right stick zooms in pulses, so a held stick keeps zooming', () => {
  const up = pad({ axes: [0, 0, 0, -0.9] });
  assert.equal(P.gameBits(up, 0), P.BIT.closer);
  assert.equal(P.gameBits(up, 120), 0);
  assert.equal(P.gameBits(up, 230), P.BIT.closer);
  assert.equal(P.gameBits(pad({ axes: [0, 0, 0, 0.9] }), 0), P.BIT.farther);
});

test('unmapped pads: the hat axis is the D-pad, and its resting 3.29 is nothing', () => {
  const hat = (v) => pad({ mapping: '', axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, v] });
  assert.equal(P.gameBits(hat(3.29), 0), 0);
  assert.equal(P.gameBits(hat(-1), 0), 0);                     // up: no driving bit
  assert.equal(P.gameBits(hat(5 / 7), 0), P.BIT.left);        // left
  assert.equal(P.gameBits(hat(-3 / 7), 0), P.BIT.right);      // right
  assert.equal(P.gameBits(hat(1 / 7), 0), P.BIT.brake);       // down
  assert.equal(P.menuHeld(hat(-1)).up, true);
  assert.equal(P.menuHeld(hat(3.29)).up, false);
});

test('activity is measured against the resting axes', () => {
  const resting = pad({ mapping: '', axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 3.29] });
  assert.equal(P.anyHeld(resting, resting.axes.slice()), false);
  assert.equal(P.anyHeld(pad({ down: [9] }), [0, 0, 0, 0]), true);
  assert.equal(P.anyHeld(pad({ axes: [0.8, 0, 0, 0] }), [0, 0, 0, 0]), true);
});

test('split-screen keys: arrows follow player 2, IJKL player 3, numpad player 4', () => {
  const has = (lines, s) => lines.some((l) => l === s);
  const one = S.keyLines(1), two = S.keyLines(2), four = S.keyLines(4);
  assert.ok(has(one, 'KEYBOARD 276 PLAYER_BIND CYCLE_TURN_LEFT 1'));
  assert.ok(has(two, 'KEYBOARD 276 PLAYER_BIND CYCLE_TURN_LEFT 2'));
  assert.ok(has(two, 'KEYBOARD 117 PLAYER_BIND CYCLE_TURN_LEFT 1'));        // stock keys_cursor.cfg
  assert.ok(has(four, 'KEYBOARD 106 PLAYER_BIND CYCLE_TURN_LEFT 3'));
  assert.ok(has(four, 'KEYBOARD 260 PLAYER_BIND CYCLE_TURN_LEFT 4'));
  assert.ok(has(two, 'KEYBOARD 260 PLAYER_BIND LOOK_LEFT 1'));               // stock default.cfg
  // every key is bound exactly once per layout
  for (const n of [1, 2, 3, 4]) {
    const keys = S.keyLines(n).map((l) => l.split(' ')[1]);
    assert.equal(new Set(keys).size, keys.length, 'layout ' + n);
  }
});

test('the screensaver watches two bots with no limits it can reach', () => {
  const L = S.SCREENSAVER;
  for (const l of ['SPECTATOR_MODE_1 1', 'SP_NUM_AIS 2', 'SP_AUTO_AIS 0', 'VIEWPORT_CONF 0', 'RESPAWN_TIME -1']) {
    assert.ok(L.includes(l), l);
  }
});
