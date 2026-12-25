// web/page/arenas.js -- THE ARENAS: preset layouts and a random one.
//
// Each arena becomes a map file (the game's aamap XML) that the page writes into
// the game's file system before a game starts, then picks with MAP_FILE. A map
// file must sit at <author>/<category>/<name>-<version>.aamap.xml, the path its
// own <Resource> line names (src/tron/gParser.cpp refuses any other), under a
// folder the game searches: /data/resource is one (web/Makefile, THE MAP BUNDLE).
//
// Every page writes every preset at startup, so a LAN game hosted on a preset
// finds the same file on the joining phone. The random arena is one file,
// random-1, rewritten for each game: only local games use it (each machine would
// roll its own), so the LAN menu offers presets only.
//
// Coordinates are the stock square's: a 500-unit arena, before SIZE_FACTOR.
// Spawns face along the axes (the game turns in right angles), and are picked
// where nothing is close and the way ahead is clear, spread out as far apart as
// they go, so the first players in get the best-separated starts.
//
// No line in this file may start with '#' (emcc's shell preprocessor).
var AAArenas = (function () {
  'use strict';

  var AUTHOR = 'Armagetron_HTML5';
  var CATEGORY = 'arena';
  var ROOT = '/data/resource';
  var STOCK = 'Anonymous/polygon/regular/square-1.0.1.aamap.xml';
  var DTD = 'AATeam/map-0.2.8.0_rc4.dtd';

  // the size menu -> SIZE_FACTOR (+2 doubles the arena; single player's default is -3)
  var SIZES = { small: -4, medium: -3, large: -2, huge: -1 };
  var SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large', huge: 'Huge' };

  // ---- geometry ------------------------------------------------------------------
  var TAU = Math.PI * 2;
  var C = 250;                                  // the centre every layout is drawn around
  var closed = function (pts) { return pts.concat([pts[0]]); };
  var ngon = function (n, r, turn) {            // a regular polygon around the centre
    var pts = [];
    for (var i = 0; i < n; i++) {
      var a = (turn || 0) + TAU * i / n;
      pts.push([C + r * Math.cos(a), C + r * Math.sin(a)]);
    }
    return closed(pts);
  };
  var rect = function (cx, cy, w, h) {
    return closed([[cx - w / 2, cy - h / 2], [cx - w / 2, cy + h / 2], [cx + w / 2, cy + h / 2], [cx + w / 2, cy - h / 2]]);
  };
  var turnPt = function (p, a) {
    var c = Math.cos(a), s = Math.sin(a), x = p[0] - C, y = p[1] - C;
    return [C + x * c - y * s, C + x * s + y * c];
  };
  // n copies of each wall, turned evenly around the centre
  var around = function (walls, n) {
    var out = [];
    for (var k = 0; k < n; k++) {
      walls.forEach(function (w) { out.push(w.map(function (p) { return turnPt(p, TAU * k / n); })); });
    }
    return out;
  };
  var cross = function (p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); };
  // a wall and its mirror images across both axes through the centre (no turned copies: those
  // make one-handed pinwheel shapes)
  var mirrored = function (walls) {
    var flip = function (w, fx, fy) { return w.map(function (p) { return [fx ? 2 * C - p[0] : p[0], fy ? 2 * C - p[1] : p[1]]; }); };
    var out = [];
    walls.forEach(function (w) { out.push(w, flip(w, true, false), flip(w, false, true), flip(w, true, true)); });
    return out;
  };
  var segDist = function (a, b, c, d) {          // the shortest distance between segments ab and cd
    var d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
    return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
  };
  var ptSeg = function (p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    var t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    var x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1];
    return Math.sqrt(x * x + y * y);
  };
  var segments = function (walls) {
    var s = [];
    walls.forEach(function (w) { for (var i = 1; i < w.length; i++) s.push([w[i - 1], w[i]]); });
    return s;
  };
  var inside = function (p, poly) {              // even-odd rule
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  // true when segment ab keeps at least gap away from every one of segs
  var clear = function (a, b, segs, gap) {
    var x0 = Math.min(a[0], b[0]) - gap, x1 = Math.max(a[0], b[0]) + gap;
    var y0 = Math.min(a[1], b[1]) - gap, y1 = Math.max(a[1], b[1]) + gap;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (Math.max(s[0][0], s[1][0]) < x0 || Math.min(s[0][0], s[1][0]) > x1 ||
          Math.max(s[0][1], s[1][1]) < y0 || Math.min(s[0][1], s[1][1]) > y1) continue;
      if (segDist(a, b, s[0], s[1]) < gap) return false;
    }
    return true;
  };

  // SOLID WALLS. A map wall is a line with no thickness, so an open line (a bar, a
  // corner, an arc) stood in the arena paper-thin. Every open line becomes the
  // outline of a box THICK wide around it: mitred at its bends, squared off at
  // its ends. Closed shapes (blocks, the diamond) already enclose solid space.
  var THICK = 10;
  var isClosed = function (w) {
    var a = w[0], b = w[w.length - 1];
    return w.length > 2 && Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  };
  var thicken = function (w) {
    if (w.length < 2 || isClosed(w)) return w;
    var h = THICK / 2, n = w.length, dirs = [], norms = [];
    for (var i = 1; i < n; i++) {
      var dx = w[i][0] - w[i - 1][0], dy = w[i][1] - w[i - 1][1], l = Math.sqrt(dx * dx + dy * dy) || 1;
      dirs.push([dx / l, dy / l]);
      norms.push([-dy / l, dx / l]);
    }
    var side = function (s) {        // s = 1: the left side, -1: the right
      var pts = [];
      var d0 = dirs[0], n0 = norms[0];
      pts.push([w[0][0] - d0[0] * h + s * n0[0] * h, w[0][1] - d0[1] * h + s * n0[1] * h]);
      for (var k = 1; k < n - 1; k++) {
        var a = norms[k - 1], b = norms[k], m = [a[0] + b[0], a[1] + b[1]];
        var ml = Math.sqrt(m[0] * m[0] + m[1] * m[1]);
        if (ml < 1e-6) { m = a; ml = 1; }                      // a U-turn: no mitre
        m = [m[0] / ml, m[1] / ml];
        var len = Math.min(h / Math.max(m[0] * b[0] + m[1] * b[1], 1e-6), h * 4);
        pts.push([w[k][0] + s * m[0] * len, w[k][1] + s * m[1] * len]);
      }
      var dl = dirs[n - 2], nl = norms[n - 2];
      pts.push([w[n - 1][0] + dl[0] * h + s * nl[0] * h, w[n - 1][1] + dl[1] * h + s * nl[1] * h]);
      return pts;
    };
    return closed(side(1).concat(side(-1).reverse()));
  };
  var solid = function (layout) { layout.walls = layout.walls.map(thicken); return layout; };

  // ---- the presets (each its own layout; 'grid' is the game's own square) ------------
  var PRESETS = [
    { id: 'grid', name: 'Open grid', desc: 'The classic square, nothing in the way.', stock: true },
    { id: 'pillars', name: 'Pillars', desc: 'Four blocks to cut around.', build: function () {
      return { outline: rect(C, C, 500, 500),
               walls: around([rect(C - 105, C - 105, 50, 50)], 4) };
    } },
    { id: 'crossroads', name: 'Crossroads', desc: 'Four rooms joined at the centre and the rim.', build: function () {
      return { outline: rect(C, C, 500, 500),
               walls: around([[[C, C - 190], [C, C - 40]]], 4) };
    } },
    { id: 'core', name: 'Core', desc: 'An octagon around a diamond core.', build: function () {
      return { outline: ngon(8, 280, TAU / 16),
               walls: [ngon(4, 62, 0)].concat(around([[[C + 150, C - 45], [C + 150, C + 45]]], 4)) };
    } },
    { id: 'halls', name: 'Halls', desc: 'A long arena split into three lanes.', build: function () {
      return { outline: rect(C, C, 660, 400),
               walls: around([[[C - 170, C - 65], [C + 170, C - 65]], rect(C - 270, C - 140, 30, 30)], 2) };
    } },
    { id: 'rings', name: 'Rings', desc: 'Broken rings around a hub.', build: function () {
      var arc = function (r, from, to, steps) {
        var pts = [];
        for (var i = 0; i <= steps; i++) {
          var a = from + (to - from) * i / steps;
          pts.push([C + r * Math.cos(a), C + r * Math.sin(a)]);
        }
        return pts;
      };
      return { outline: ngon(24, 270, 0),
               walls: [ngon(8, 45, TAU / 16)].concat(around([arc(160, 0.25, TAU / 4 - 0.25, 6)], 4)) };
    } },
    { id: 'islands', name: 'Islands', desc: 'A grid of small blocks around an open middle.', build: function () {
      var walls = [];
      [-1, 0, 1].forEach(function (i) {
        [-1, 0, 1].forEach(function (j) { if (i || j) walls.push(rect(C + i * 125, C + j * 125, 34, 34)); });
      });
      return { outline: rect(C, C, 520, 520), walls: walls };
    } },
    { id: 'gates', name: 'Gates', desc: 'A walled middle with four gates.', build: function () {
      var h = 110, g = 35;   // half the inner square, half a gate
      return { outline: rect(C, C, 520, 520),
               walls: around([[[C - h, C - g], [C - h, C - h], [C - g, C - h]]], 4)
                 .concat([rect(C, C, 26, 26)]) };
    } },
  ];

  // ---- the random arena ------------------------------------------------------------
  // A seeded generator (mulberry32), so a seed always gives the same arena.
  var rng = function (seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  var OUTLINES = [
    { outline: function () { return rect(C, C, 500, 500); }, n: 4 },
    { outline: function () { return rect(C, C, 560, 560); }, n: 4 },
    { outline: function () { return ngon(8, 285, TAU / 16); }, n: 4 },
    { outline: function () { return ngon(4, 320, 0); }, n: 4 },                     // a diamond
    { outline: function () { return ngon(6, 300, 0); }, n: 4 },
    { outline: function () { return rect(C, C, 660, 420); }, n: 4 },
    { outline: function () { return ngon(20, 280, 0); }, n: 4 },
  ];
  // one piece, before it is copied around the centre
  var PIECES = [
    function (r) {     // a block
      var w = 25 + r() * 40, h = 25 + r() * 40, d = 70 + r() * 150, a = r() * TAU;
      return [rect(C + d * Math.cos(a), C + d * Math.sin(a), w, h)];
    },
    function (r) {     // a bar, straight along an axis
      var d = 60 + r() * 160, a = r() * TAU, len = 60 + r() * 120, along = r() < 0.5;
      var x = C + d * Math.cos(a), y = C + d * Math.sin(a);
      return [along ? [[x - len / 2, y], [x + len / 2, y]] : [[x, y - len / 2], [x, y + len / 2]]];
    },
    function (r) {     // a corner
      var d = 80 + r() * 140, a = r() * TAU, l1 = 40 + r() * 70, l2 = 40 + r() * 70;
      var x = C + d * Math.cos(a), y = C + d * Math.sin(a);
      var sx = r() < 0.5 ? 1 : -1, sy = r() < 0.5 ? 1 : -1;
      return [[[x + sx * l1, y], [x, y], [x, y + sy * l2]]];
    },
    function (r) {     // a slanted bar
      var d = 80 + r() * 140, a = r() * TAU, len = 50 + r() * 90, t = r() < 0.5 ? TAU / 8 : -TAU / 8;
      var x = C + d * Math.cos(a), y = C + d * Math.sin(a), dx = Math.cos(t) * len / 2, dy = Math.sin(t) * len / 2;
      return [[[x - dx, y - dy], [x + dx, y + dy]]];
    },
  ];
  var CENTRES = [
    function () { return []; },
    function (r) { var s = 30 + r() * 50; return [rect(C, C, s, s)]; },
    function (r) { return [ngon(4, 35 + r() * 40, 0)]; },
    function (r) {     // a plus with a gap in the middle
      var g = 30 + r() * 20, l = g + 50 + r() * 70;
      return around([[[C, C - l], [C, C - g]]], 4);
    },
  ];

  var MARGIN = 32;     // how close a piece may come to the rim or another piece
  var fits = function (piece, outline, placed) {
    var rim = segments([outline]), segs = segments(piece);
    for (var i = 0; i < piece.length; i++) {
      for (var j = 0; j < piece[i].length; j++) if (!inside(piece[i][j], outline)) return false;
    }
    for (var k = 0; k < segs.length; k++) {
      if (!clear(segs[k][0], segs[k][1], rim, MARGIN)) return false;
      if (!clear(segs[k][0], segs[k][1], placed, MARGIN)) return false;
    }
    return true;
  };
  // the mirror images of a piece may not crowd each other (a piece on an axis meets its own copy)
  var apart = function (copies) {
    for (var i = 0; i < copies.length; i++) {
      for (var j = i + 1; j < copies.length; j++) {
        var a = segments([copies[i]]), bb = segments([copies[j]]);
        for (var k = 0; k < a.length; k++) if (!clear(a[k][0], a[k][1], bb, MARGIN)) return false;
      }
    }
    return true;
  };
  var randomLayout = function (seed) {
    var r = rng(seed);
    var shape = OUTLINES[Math.floor(r() * OUTLINES.length)];
    var outline = shape.outline();
    var walls = [];
    var add = function (piece) {
      if (!fits(piece, outline, segments(walls))) return false;
      walls = walls.concat(piece);
      return true;
    };
    add(CENTRES[Math.floor(r() * CENTRES.length)](r));
    var want = 1 + Math.floor(r() * 3), tries = 0;
    while (want > 0 && tries++ < 40) {
      var copies = mirrored(PIECES[Math.floor(r() * PIECES.length)](r));
      if (apart(copies) && add(copies)) want--;
    }
    return { outline: outline, walls: walls };
  };

  // ---- spawns ------------------------------------------------------------------------
  var DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  var spawnsFor = function (layout, count) {
    var segs = segments([layout.outline].concat(layout.walls));
    var xs = layout.outline.map(function (p) { return p[0]; }), ys = layout.outline.map(function (p) { return p[1]; });
    var cand = [];
    for (var x = Math.min.apply(null, xs) + 20; x < Math.max.apply(null, xs); x += 25) {
      for (var y = Math.min.apply(null, ys) + 20; y < Math.max.apply(null, ys); y += 25) {
        var p = [x, y];
        if (!inside(p, layout.outline) || !clear(p, p, segs, 30)) continue;
        DIRS.forEach(function (d) {
          var toC = [C - x, C - y], l = Math.sqrt(toC[0] * toC[0] + toC[1] * toC[1]) || 1;
          if ((d[0] * toC[0] + d[1] * toC[1]) / l < -0.3) return;          // not straight out at the rim
          var ahead = [x + d[0] * 120, y + d[1] * 120];
          if (!clear(p, ahead, segs, 14)) return;                         // the way ahead is clear
          cand.push({ p: p, d: d });
        });
      }
    }
    if (!cand.length) return [];
    // the first start: the candidate farthest from the centre; then always the
    // one farthest from every start picked so far
    var dist = function (a, b) { var x = a[0] - b[0], y = a[1] - b[1]; return Math.sqrt(x * x + y * y); };
    var first = cand.reduce(function (b, c) { return dist(c.p, [C, C]) > dist(b.p, [C, C]) ? c : b; });
    var chosen = [first];
    var near = cand.map(function (c) { return dist(c.p, first.p); });   // each one's distance to the nearest start
    while (chosen.length < count) {
      var bi = -1, bestD = -1;
      for (var i = 0; i < cand.length; i++) if (near[i] > bestD) { bestD = near[i]; bi = i; }
      if (bi < 0 || bestD < 40) break;
      var pick = cand[bi];
      chosen.push(pick);
      for (var k = 0; k < cand.length; k++) near[k] = Math.min(near[k], dist(cand[k].p, pick.p));
    }
    return chosen;
  };

  // ---- the map file -----------------------------------------------------------------------
  var num = function (v) { return String(Math.round(v * 10) / 10); };
  var pathFor = function (name, version) { return AUTHOR + '/' + CATEGORY + '/' + name + '-' + version + '.aamap.xml'; };
  var toXml = function (name, version, layout, spawns) {
    // everything moved so the arena's corner is at 0,0, as the stock maps are
    var xs = layout.outline.map(function (p) { return p[0]; }), ys = layout.outline.map(function (p) { return p[1]; });
    var ox = Math.min.apply(null, xs), oy = Math.min.apply(null, ys);
    var pt = function (p) { return '<Point x="' + num(p[0] - ox) + '" y="' + num(p[1] - oy) + '"/>'; };
    var wall = function (w) { return '      <Wall>' + w.map(pt).join('') + '</Wall>'; };
    return [
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
      '<!DOCTYPE Resource SYSTEM "' + DTD + '">',
      '<Resource type="aamap" name="' + name + '" version="' + version + '" author="' + AUTHOR + '" category="' + CATEGORY + '">',
      '  <Map version="2">',
      '   <World>',
      '    <Field>',
    ].concat(spawns.map(function (s) {
      return '      <Spawn x="' + num(s.p[0] - ox) + '" y="' + num(s.p[1] - oy) + '" xdir="' + s.d[0] + '" ydir="' + s.d[1] + '"/>';
    }), [wall(layout.outline)], layout.walls.map(wall), [
      '    </Field>',
      '   </World>',
      '  </Map>',
      '</Resource>', '',
    ]).join('\n');
  };

  // An arena, ready to write: { id, name, path, xml, layout, spawns }. A preset by
  // id; 'random' with a seed (a new one when none is given).
  var SPAWNS = 12;
  var build = function (id, seed) {
    if (id === 'random') {
      if (seed === undefined) seed = Math.floor(Math.random() * 0x7fffffff);
      var tries = 0, layout, spawns;
      do {
        layout = solid(randomLayout(seed + tries * 7919));
        spawns = spawnsFor(layout, SPAWNS);
      } while (spawns.length < 8 && ++tries < 20);
      if (spawns.length < 8) return build('grid');
      return { id: 'random', name: 'Random', seed: seed, path: pathFor('random', '1'),
               xml: toXml('random', '1', layout, spawns), layout: layout, spawns: spawns };
    }
    var p = PRESETS.filter(function (q) { return q.id === id; })[0] || PRESETS[0];
    if (p.stock) {
      return { id: p.id, name: p.name, path: STOCK, xml: null, layout: { outline: rect(C, C, 500, 500), walls: [] }, spawns: [] };
    }
    var l = solid(p.build());
    var s = spawnsFor(l, SPAWNS);
    return { id: p.id, name: p.name, path: pathFor(p.id, '1'), xml: toXml(p.id, '1', l, s), layout: l, spawns: s };
  };

  // The game's file system: write one arena's file (FS is Module.FS).
  var write = function (FS, arena) {
    if (!arena.xml || !FS) return arena;
    var file = ROOT + '/' + arena.path;
    try { FS.mkdirTree(file.replace(/\/[^/]+$/, '')); } catch (e) { /* already there */ }
    FS.writeFile(file, arena.xml);
    return arena;
  };
  var installed = false;
  var install = function (FS) {
    if (installed || !FS) return;
    installed = true;
    PRESETS.forEach(function (p) { if (!p.stock) write(FS, build(p.id)); });
    write(FS, build('random'));          // so a saved MAP_FILE naming it always finds a file
  };

  // The config lines that start a game on an arena: MAP_FILE and the size, for a
  // local game (SP_SIZE_FACTOR) or a hosted one (SIZE_FACTOR).
  var lines = function (arena, size, hosted) {
    var f = SIZES[size];
    if (f === undefined) f = SIZES.medium;
    return ['MAP_FILE ' + arena.path, (hosted ? 'SIZE_FACTOR ' : 'SP_SIZE_FACTOR ') + f];
  };

  // A small picture of an arena for the menu: SVG markup, the walls in a 100 x 100 box.
  var preview = function (arena) {
    var l = arena.layout, all = [l.outline].concat(l.walls);
    var xs = [], ys = [];
    l.outline.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); });
    var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
    var s = 92 / Math.max(Math.max.apply(null, xs) - x0, Math.max.apply(null, ys) - y0);
    var w = (Math.max.apply(null, xs) - x0) * s, h = (Math.max.apply(null, ys) - y0) * s;
    var tx = function (p) { return num(4 + (92 - w) / 2 + (p[0] - x0) * s) + ',' + num(4 + (92 - h) / 2 + (p[1] - y0) * s); };
    var out = all.map(function (wl, i) {
      return '<polyline points="' + wl.map(tx).join(' ') + '" class="' + (i ? 'aw' : 'ar') + '"/>';
    });
    (arena.spawns || []).slice(0, 4).forEach(function (sp) {
      var p = tx(sp.p).split(',');
      out.push('<circle cx="' + p[0] + '" cy="' + p[1] + '" r="1.6" class="as"/>');
    });
    return out.join('');
  };

  return {
    PRESETS: PRESETS.map(function (p) { return { id: p.id, name: p.name, desc: p.desc }; }),
    SIZES: SIZES, SIZE_NAMES: SIZE_NAMES, STOCK: STOCK,
    build: build, write: write, install: install, lines: lines, preview: preview,
    // for the tests
    _segDist: segDist, _inside: inside,
  };
})();
if (typeof window !== 'undefined') window.AAArenas = AAArenas;
