// web/page/touch-seats.js: touch split screen's layout, layers and zones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPageModule } from './load-page-module.mjs';

const T = loadPageModule('web/page/touch-seats.js', 'AATouchSeats');
const same = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);

test('two players: side by side on a wide picture, stacked on a tall one, or as asked', () => {
  assert.equal(T.layout(2, 'auto', false, 1920, 1080).conf, 2);
  assert.equal(T.layout(2, 'auto', false, 1080, 1080).conf, 1);
  assert.equal(T.layout(2, 'portrait', false, 1920, 1080).conf, 1);
  assert.equal(T.layout(2, 'landscape', false, 800, 1600).conf, 2);
});

test('facing: player 2 turned; stacked, player 2 at the top (the far end)', () => {
  const side = T.layout(2, 'landscape', true, 1920, 1080);
  same([side.turn, side.swap], [2, 0]);
  same(side.views.map((v) => v.turned), [false, true]);
  assert.equal(side.views[1].x, 0.5);
  const up = T.layout(2, 'portrait', true, 1080, 1080);
  same([up.conf, up.turn, up.swap], [1, 2, 1]);
  same(up.views.map((v) => [v.y, v.turned]), [[0.5, false], [0, true]]);
  const sameWay = T.layout(2, 'portrait', false, 1080, 1080);
  same([sameWay.turn, sameWay.swap], [0, 0]);
  same(sameWay.views.map((v) => v.y), [0, 0.5]);
});

test('three and four players: the engine\'s own splits, nobody turned', () => {
  const three = T.layout(3, 'auto', true, 1920, 1080);
  same([three.conf, three.turn], [3, 0]);
  same(three.views.map((v) => [v.x, v.y, v.w, v.h]), [[0, 0, 1, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]);
  const four = T.layout(4, 'portrait', true, 1920, 1080);
  same([four.conf, four.turn], [5, 0]);
  same(four.views.map((v) => [v.x, v.y]), [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]);
});

test('a layer reaches the window edge where its view meets the picture edge', () => {
  // a phone held upright: the picture at the top, the pad space below it
  const pic = { left: 0, top: 0, width: 400, height: 400 }, win = { width: 400, height: 800 };
  same(T.place({ x: 0, y: 0.5, w: 1, h: 0.5 }, pic, win), { left: 0, top: 200, width: 400, height: 600 });
  same(T.place({ x: 0, y: 0, w: 1, h: 0.5 }, pic, win), { left: 0, top: 0, width: 400, height: 200 });
  // side by side, the picture centred: the halves meet in the middle
  const wide = { left: 100, top: 0, width: 800, height: 400 };
  same(T.place({ x: 0.5, y: 0, w: 0.5, h: 1 }, wide, { width: 1000, height: 400 }), { left: 500, top: 0, width: 500, height: 400 });
});

test('zones: halves turn, the middle brakes only with the brake on', () => {
  assert.equal(T.zoneAt(0.1, 0.5, true), T.BIT.left);
  assert.equal(T.zoneAt(0.9, 0.5, true), T.BIT.right);
  assert.equal(T.zoneAt(0.5, 0.5, true), T.BIT.brake);
  assert.equal(T.zoneAt(0.45, 0.5, false), T.BIT.left);
  assert.equal(T.zoneAt(0.55, 0.5, false), T.BIT.right);
});
