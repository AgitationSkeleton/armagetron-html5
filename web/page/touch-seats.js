// web/page/touch-seats.js -- TOUCH SPLIT SCREEN: EACH TOUCH PLAYER'S OWN
// CONTROLS OVER THEIR OWN PART OF THE SCREEN (as ShareDoom and ShareQuake do it).
//
// Split screen (web/page/shell-ui.js) lets a player pick "Touch screen" as
// their controls. Every such player gets a layer over their view: the left
// half turns left, the right half turns right, and with Settings > Touch >
// Brake on, a strip in the middle brakes. A layer's fingers drive its own
// player straight through aa_web_pad(player, bits) (src/emscripten/eWebPage.cpp),
// the way gamepads do (web/page/gamepad.js ORs these bits into its own), so
// two players' thumbs never fight over one key.
//
// SEATS (two players with touch): "Facing", one player at either end of a
// phone or tablet, player 2's view and controls turned 180 degrees (the engine
// draws the turn: WEB_VIEWPORT_TURN, src/render/rViewport.cpp), or "Same way".
// ORIENTATION: two views side by side (landscape) or stacked (portrait), or
// by the picture's shape (auto). Stacked and facing, player 2 is at the top,
// the far end (WEB_VIEWPORT_SWAP).
//
// A layer reaches past its view to the window's edge wherever its view
// touches the picture's edge: on a phone held upright (the picture at the
// top, the pad space below), player 1's controls take the space below too.
//
// No line in this file may start with '#' (emcc's shell preprocessor).
var AATouchSeats = (function () {
  'use strict';

  var BIT = { left: 1, right: 2, brake: 4 };   // = gamepad.js BIT, se_padActions

  // The engine's split for n players, and each player's view in top-down
  // fractions of the picture. w, h: the picture's shape.
  //   { conf: VIEWPORT_CONF, swap: WEB_VIEWPORT_SWAP, turn: WEB_VIEWPORT_TURN,
  //     views: [{ x, y, w, h, turned }] (one per player) }
  var layout = function (n, orient, facing, w, h) {
    n = Math.max(1, Math.min(4, n | 0));
    if (n === 1) return { conf: 0, swap: 0, turn: 0, views: [{ x: 0, y: 0, w: 1, h: 1, turned: false }] };
    if (n === 3) {
      return { conf: 3, swap: 0, turn: 0, views: [
        { x: 0, y: 0, w: 1, h: 0.5, turned: false },
        { x: 0, y: 0.5, w: 0.5, h: 0.5, turned: false },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5, turned: false }] };
    }
    if (n === 4) {
      return { conf: 5, swap: 0, turn: 0, views: [0, 1, 2, 3].map(function (i) {
        return { x: (i % 2) * 0.5, y: Math.floor(i / 2) * 0.5, w: 0.5, h: 0.5, turned: false };
      }) };
    }
    // two: side by side when the halves come out nearer the usual shape (FTE's rule, as ShareQuake)
    var side = orient === 'landscape' ? true : orient === 'portrait' ? false : (w || 16) / (h || 10) > 1.6;
    if (side) {
      return { conf: 2, swap: 0, turn: facing ? 2 : 0, views: [
        { x: 0, y: 0, w: 0.5, h: 1, turned: false },
        { x: 0.5, y: 0, w: 0.5, h: 1, turned: !!facing }] };
    }
    if (facing) {
      return { conf: 1, swap: 1, turn: 2, views: [
        { x: 0, y: 0.5, w: 1, h: 0.5, turned: false },
        { x: 0, y: 0, w: 1, h: 0.5, turned: true }] };
    }
    return { conf: 1, swap: 0, turn: 0, views: [
      { x: 0, y: 0, w: 1, h: 0.5, turned: false },
      { x: 0, y: 0.5, w: 1, h: 0.5, turned: false }] };
  };

  // A view's layer on the page, in CSS pixels: pic is the picture's box
  // ({ left, top, width, height }), win the window's ({ width, height }). An
  // edge of the view on the picture's edge goes out to the window's edge.
  var place = function (view, pic, win) {
    var e = 1e-6;
    var l = pic.left + view.x * pic.width, t = pic.top + view.y * pic.height;
    var r = l + view.w * pic.width, b = t + view.h * pic.height;
    if (view.x < e) l = 0;
    if (view.y < e) t = 0;
    if (view.x + view.w > 1 - e) r = win.width;
    if (view.y + view.h > 1 - e) b = win.height;
    return { left: l, top: t, width: Math.max(0, r - l), height: Math.max(0, b - t) };
  };

  // Which control a point is, in the layer's own frame (turned layers: their
  // own way up), x and y fractions of the layer. brake: the middle strip is on.
  var zoneAt = function (fx, fy, brake) {
    if (brake && fx >= 0.36 && fx <= 0.64) return BIT.brake;
    return fx < 0.5 ? BIT.left : BIT.right;
  };

  // hooks: {
  //   send(player, bits)  the player's held controls (gamepad.js ORs them in)
  //   pause()             the pause button (player 1's layer)
  //   brake()             true: the middle strip brakes (Settings > Touch > Brake)
  //   log(line)
  // }
  var create = function (hooks) {
    var root = null, seats = [], key = '';
    var bits = [0, 0, 0, 0];

    var setBits = function (player, b) {
      if (bits[player] === b) return;
      bits[player] = b;
      hooks.send(player, b);
    };
    var seatBits = function (s) {
      var b = 0;
      s.fingers.forEach(function (z) { b |= z; });
      setBits(s.player, b);
      s.left.classList.toggle('aa-down', !!(b & BIT.left));
      s.right.classList.toggle('aa-down', !!(b & BIT.right));
      s.brake.classList.toggle('aa-down', !!(b & BIT.brake));
    };
    var build = function (spec) {
      var el = document.createElement('div');
      el.className = 'aa-seat' + (spec.turned ? ' aa-seat-turned' : '');
      el.innerHTML = '<div class="aa-seat-zone aa-seat-left">&#9664;</div>' +
                     '<div class="aa-seat-zone aa-seat-brake">BRAKE</div>' +
                     '<div class="aa-seat-zone aa-seat-right">&#9654;</div>' +
                     '<span class="aa-seat-tag"></span>' +
                     (spec.player === 0 ? '<button type="button" class="aa-seat-pause" aria-label="Pause">II</button>' : '');
      var s = { player: spec.player, view: spec.view, el: el, fingers: new Map(),
                left: el.querySelector('.aa-seat-left'), right: el.querySelector('.aa-seat-right'),
                brake: el.querySelector('.aa-seat-brake') };
      var tag = el.querySelector('.aa-seat-tag');
      tag.textContent = spec.name || 'P' + (spec.player + 1);
      if (spec.color) tag.style.borderColor = tag.style.color = spec.color;
      var at = function (ev) {
        var r = el.getBoundingClientRect();
        var fx = (ev.clientX - r.left) / (r.width || 1), fy = (ev.clientY - r.top) / (r.height || 1);
        if (spec.turned) { fx = 1 - fx; fy = 1 - fy; }   // (the box is the same turned; the layer's own way up)
        return zoneAt(fx, fy, !!(hooks.brake && hooks.brake()));
      };
      el.addEventListener('pointerdown', function (ev) {
        if (ev.target.classList.contains('aa-seat-pause')) return;
        ev.preventDefault();
        try { el.setPointerCapture(ev.pointerId); } catch (e) { /* gone already */ }
        s.fingers.set(ev.pointerId, at(ev));
        seatBits(s);
      });
      var up = function (ev) {
        if (!s.fingers.has(ev.pointerId)) return;
        s.fingers.delete(ev.pointerId);
        seatBits(s);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      el.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
      var pb = el.querySelector('.aa-seat-pause');
      if (pb) pb.addEventListener('click', function (ev) { ev.preventDefault(); releaseAll(); if (hooks.pause) hooks.pause(); });
      return s;
    };
    var releaseAll = function () {
      seats.forEach(function (s) { s.fingers.clear(); seatBits(s); });
    };
    var position = function () {
      if (!root) return;
      var canvas = document.getElementById('canvas');
      if (!canvas) return;
      var r = canvas.getBoundingClientRect();
      var pic = { left: r.left, top: r.top, width: r.width, height: r.height };
      var win = { width: window.innerWidth, height: window.innerHeight };
      seats.forEach(function (s) {
        var p = place(s.view, pic, win);
        s.el.style.left = p.left + 'px';
        s.el.style.top = p.top + 'px';
        s.el.style.width = p.width + 'px';
        s.el.style.height = p.height + 'px';
        s.el.classList.toggle('aa-seat-brakeon', !!(hooks.brake && hooks.brake()));
      });
    };
    // specs: [{ player, view, turned, name, color }] (touch players only), or
    // null / [] for none. The same list again changes nothing.
    var show = function (specs) {
      var k = specs && specs.length ? JSON.stringify(specs) : '';
      if (k === key) { position(); return; }
      stop();
      key = k;
      if (!k) return;
      root = document.createElement('div');
      root.id = 'aa-seats';
      specs.forEach(function (spec) {
        var s = build(spec);
        seats.push(s);
        root.appendChild(s.el);
      });
      document.body.appendChild(root);
      document.documentElement.classList.add('aa-seats');
      window.addEventListener('resize', position);
      position();
      if (hooks.log) hooks.log('[SEATS] ' + specs.map(function (sp) { return 'P' + (sp.player + 1) + (sp.turned ? ' turned' : ''); }).join(', '));
    };
    var stop = function () {
      releaseAll();
      seats = [];
      key = '';
      if (root) { root.remove(); root = null; }
      document.documentElement.classList.remove('aa-seats');
      window.removeEventListener('resize', position);
    };
    return { show: show, stop: stop, releaseAll: releaseAll, bits: function (p) { return bits[p] || 0; },
             active: function () { return !!root; } };
  };

  return { create: create, layout: layout, place: place, zoneAt: zoneAt, BIT: BIT };
})();
