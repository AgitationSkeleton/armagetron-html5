// The arenas (web/page/arenas.js): presets and random layouts as map files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPageModule } from './load-page-module.mjs';

const A = loadPageModule('web/page/arenas.js', 'AAArenas');

const segs = (walls) => walls.flatMap((w) => w.slice(1).map((p, i) => [w[i], p]));
// every spawn is inside the arena, clear of every wall, and faces along an axis
const checkSpawns = (a, label) => {
  const all = segs([a.layout.outline, ...a.layout.walls]);
  for (const s of a.spawns) {
    assert.ok(A._inside(s.p, a.layout.outline), label + ': spawn inside');
    const near = Math.min(...all.map(([p, q]) => A._segDist(s.p, s.p, p, q)));
    assert.ok(near >= 29, label + ': spawn clear of walls (' + near + ')');
    assert.equal(Math.abs(s.d[0]) + Math.abs(s.d[1]), 1, label + ': axis direction');
  }
};

test('every preset builds a map file at the path its Resource line names', () => {
  for (const p of A.PRESETS) {
    const a = A.build(p.id);
    if (p.id === 'grid') { assert.equal(a.path, A.STOCK); assert.equal(a.xml, null); continue; }
    const m = /author="([^"]+)" category="([^"]+)"/.exec(a.xml);
    const n = /name="([^"]+)" version="([^"]+)"/.exec(a.xml);
    assert.equal(a.path, `${m[1]}/${m[2]}/${n[1]}-${n[2]}.aamap.xml`);
    assert.equal(a.spawns.length, 12, p.id);
    checkSpawns(a, p.id);
    assert.ok(a.xml.includes('<!DOCTYPE Resource SYSTEM "AATeam/map-0.2.8.0_rc4.dtd">'));
    assert.ok(!/NaN|undefined/.test(a.xml), p.id + ': no bad numbers');
  }
});

test('a random arena: the same seed gives the same arena, and there are enough starts', () => {
  assert.equal(A.build('random', 42).xml, A.build('random', 42).xml);
  assert.notEqual(A.build('random', 42).xml, A.build('random', 43).xml);
  for (let s = 0; s < 40; s++) {
    const a = A.build('random', s);
    assert.ok(a.spawns.length >= 8, 'seed ' + s);
    checkSpawns(a, 'seed ' + s);
    assert.ok(!/NaN|undefined/.test(a.xml), 'seed ' + s);
  }
});

test('config lines: the map file and the size, local or hosted', () => {
  const a = A.build('pillars');
  assert.deepEqual([...A.lines(a, 'large')], ['MAP_FILE ' + a.path, 'SP_SIZE_FACTOR -2']);
  assert.deepEqual([...A.lines(a, 'nonsense', true)], ['MAP_FILE ' + a.path, 'SIZE_FACTOR -3']);
});

test('write puts the file under /data/resource, once per call', () => {
  const files = {};
  const FS = { mkdirTree: () => {}, writeFile: (f, d) => { files[f] = d; } };
  const a = A.write(FS, A.build('core'));
  assert.equal(files['/data/resource/' + a.path], a.xml);
  A.write(FS, A.build('grid'));            // the stock square is the game's own file
  assert.equal(Object.keys(files).length, 1);
});

test('the preview is SVG polylines for the rim and walls', () => {
  const svg = A.preview(A.build('gates'));
  assert.equal((svg.match(/class="ar"/g) || []).length, 1);
  assert.ok((svg.match(/class="aw"/g) || []).length >= 4);
});

test('the mode screen: bots, time and score made whole, then config lines', () => {
  const S = loadPageModule('web/page/shell-ui.js', 'AAShellUI', {
    location: { search: '?bridge=ws://127.0.0.1:8010', hostname: 'localhost', pathname: '/' },
    URLSearchParams, window: {}, AAArenas: A,
  });
  const dm = S.matchConfig('deathmatch', { bots: '9', time: 'x' });
  assert.deepEqual({ ...dm }, { bots: 4, time: 5, score: 25 });
  assert.deepEqual([...S.matchLines('deathmatch', { bots: 2, time: 0, score: 50 })],
    ['SP_NUM_AIS 2', 'SP_AUTO_AIS 0', 'SP_LIMIT_TIME 100000', 'SP_LIMIT_SCORE 50']);
  const cl = S.matchConfig('classic', {});
  assert.equal(cl.bots, 'auto');
  assert.deepEqual([...S.matchLines('classic', cl)].slice(0, 2), ['SP_NUM_AIS 1', 'SP_AUTO_AIS 1']);
  // split screen offers every arena and size
  const c = S.splitConfig({ arena: 'islands', size: 'huge' });
  assert.equal(c.arena, 'islands');
  assert.equal(c.size, 'huge');
  assert.equal(S.splitConfig({ arena: 'nope' }).arena, 'grid');
});

test('walls are solid: every wall inside the arena is a closed box, at least 10 wide', () => {
  const closedWall = (w) => w.length > 3 && Math.hypot(w[0][0] - w.at(-1)[0], w[0][1] - w.at(-1)[1]) < 1e-6;
  const arenas = A.PRESETS.filter((p) => p.id !== 'grid').map((p) => A.build(p.id));
  for (let s = 1; s <= 40; s++) arenas.push(A.build('random', s * 104729));
  for (const a of arenas) {
    for (const w of a.layout.walls) {
      assert.ok(closedWall(w), a.id + (a.seed ? ' ' + a.seed : '') + ': a closed wall');
      const xs = w.map((p) => p[0]), ys = w.map((p) => p[1]);
      const minSide = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      assert.ok(minSide >= 9.9, a.id + ': no paper-thin wall (' + minSide + ')');
    }
  }
});
