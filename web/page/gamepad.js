// web/page/gamepad.js -- GAMEPADS, THROUGH THE BROWSER'S GAMEPAD API.
//
// Polled once per animation frame. Pad k drives local player k (the first pad
// drives player 1 alongside the keyboard). Two outputs:
//
//   - IN A GAME, each pad's held controls become bits that go to the engine
//     through aa_web_pad(player, bits) (src/emscripten/eWebPage.cpp), which
//     calls the player's actions directly -- no fake key presses, so four
//     pads never fight over one key. Bit order = se_padActions there.
//   - IN OUR MENUS, pads produce menu events (up, down, left, right, accept,
//     back, start) with key-like auto-repeat, which web/page/shell-ui.js maps
//     onto its own focus handling.
//
// Standard mapping (https://w3c.github.io/gamepad/#remapping):
//   turn        D-pad left/right, LB/RB, left stick
//   brake       A, RT, D-pad down
//   glance      right stick left/right, B back
//   camera      X or R3 first/third person, Y switch view,
//               right stick up/down closer/farther
//   menu        Start (or Back/Select)
//
// No line in this file may start with '#' (emcc's shell preprocessor).
var AAGamepad = (function () {
  'use strict';

  var BIT = { left: 1, right: 2, brake: 4, glanceLeft: 8, glanceRight: 16, glanceBack: 32,
              firstPerson: 64, closer: 128, farther: 256, switchView: 512 };
  var STICK = 0.55, TRIGGER = 0.35;
  var ZOOM_PULSE_MS = 110;

  var pressed = function (pad, i) {
    var b = pad.buttons && pad.buttons[i];
    return !!b && (b.pressed || b.value > 0.5);
  };
  var value = function (pad, i) { var b = pad.buttons && pad.buttons[i]; return b ? b.value || (b.pressed ? 1 : 0) : 0; };
  var axis = function (pad, i) { var a = pad.axes && pad.axes[i]; return typeof a === 'number' && Math.abs(a) <= 1 ? a : 0; };

  // A pad the browser does not know (mapping '') often reports its D-pad as one
  // "hat" axis, the last one: -1 up, then clockwise in steps of 2/7, and a value
  // outside -1..1 (3.29 on a common Switch-style pad) when centred. Returns
  // which of up/right/down/left it holds.
  var hat = function (pad) {
    var none = { up: false, right: false, down: false, left: false };
    if (pad.mapping === 'standard' || !pad.axes || pad.axes.length < 9) return none;
    var v = pad.axes[pad.axes.length - 1];
    if (typeof v !== 'number' || Math.abs(v) > 1.01) return none;
    var step = Math.round((v + 1) * 3.5) % 8;     // 0 up, 1 up-right ... 7 up-left
    return { up: step === 7 || step <= 1, right: step >= 1 && step <= 3,
             down: step >= 3 && step <= 5, left: step >= 5 && step <= 7 };
  };
  var dpad = function (pad) {
    var h = hat(pad);
    return { up: pressed(pad, 12) || h.up, down: pressed(pad, 13) || h.down,
             left: pressed(pad, 14) || h.left, right: pressed(pad, 15) || h.right };
  };

  // The held-controls bits for one pad. A stick past the threshold counts as a
  // held button (turns act once per press, so a held stick is one turn).
  // Holding the right stick up/down zooms in pulses (the zoom acts per press).
  var gameBits = function (pad, now) {
    var bits = 0;
    var lx = axis(pad, 0), rx = axis(pad, 2), ry = axis(pad, 3), d = dpad(pad);
    if (d.left || pressed(pad, 4) || lx < -STICK) bits |= BIT.left;
    if (d.right || pressed(pad, 5) || lx > STICK) bits |= BIT.right;
    if (pressed(pad, 0) || d.down || value(pad, 7) > TRIGGER) bits |= BIT.brake;
    if (rx < -STICK) bits |= BIT.glanceLeft;
    if (rx > STICK) bits |= BIT.glanceRight;
    if (pressed(pad, 1)) bits |= BIT.glanceBack;
    if (pressed(pad, 2) || pressed(pad, 11)) bits |= BIT.firstPerson;
    if (pressed(pad, 3)) bits |= BIT.switchView;
    var pulse = Math.floor((now || 0) / ZOOM_PULSE_MS) % 2 === 0;
    if (ry < -STICK && pulse) bits |= BIT.closer;
    if (ry > STICK && pulse) bits |= BIT.farther;
    return bits;
  };

  // The menu directions and buttons a pad holds right now.
  var menuHeld = function (pad) {
    var lx = axis(pad, 0), ly = axis(pad, 1), d = dpad(pad);
    return {
      up: d.up || ly < -STICK,
      down: d.down || ly > STICK,
      left: d.left || lx < -STICK,
      right: d.right || lx > STICK,
      accept: pressed(pad, 0),
      back: pressed(pad, 1),
      start: pressed(pad, 9) || pressed(pad, 8),
    };
  };
  // Input at all, measured against where the axes rested when the pad was
  // first seen (triggers and hats rest at odd values on some pads).
  var anyHeld = function (pad, rest) {
    for (var i = 0; pad.buttons && i < pad.buttons.length; i++) if (pressed(pad, i)) return true;
    for (var j = 0; pad.axes && j < pad.axes.length; j++) {
      if (Math.abs(pad.axes[j] - ((rest && rest[j]) || 0)) > STICK) return true;
    }
    return false;
  };

  // hooks: {
  //   mode(): 'game' | 'menu' | 'off'   what the pads drive right now
  //   menu(event, padIndex)             'up' 'down' 'left' 'right' 'accept' 'back' 'start'
  //   player(k)                         optional: the player (0-3) pad k drives, -1 none;
  //                                     without it pad k drives player k
  //   extra(p)                          optional: more bits for player p (touch split screen)
  //   activity()                        any pad input (the screensaver's idle timer)
  //   log(line)
  // }
  var create = function (Module, hooks) {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    var sent = [0, 0, 0, 0];
    var held = {};          // 'pad:event' -> next repeat time
    var known = {};
    var send = function (player, bits) {
      if (sent[player] === bits) return;
      sent[player] = bits;
      var f = Module['_aa_web_pad'];
      if (f) f(player, bits);
    };
    var pads = function () {
      var list = [];
      var raw = navigator.getGamepads() || [];
      for (var i = 0; i < raw.length; i++) if (raw[i] && raw[i].connected !== false) list.push(raw[i]);
      return list;
    };
    var frame = function (now) {
      var list = pads();
      var mode = hooks.mode();
      var bits = [0, 0, 0, 0];
      for (var k = 0; k < list.length; k++) {
        var pad = list[k];
        if (!known[pad.index]) {
          known[pad.index] = Array.prototype.slice.call(pad.axes || []);
          if (hooks.log) hooks.log('[PAD] ' + (k + 1) + ': ' + pad.id + (pad.mapping ? ' (' + pad.mapping + ')' : ''));
        }
        if (anyHeld(pad, known[pad.index]) && hooks.activity) hooks.activity();
        var m = menuHeld(pad);
        if (mode === 'game' && k < 4) {
          var pl = hooks.player ? hooks.player(k) : k;
          if (pl >= 0 && pl < 4) bits[pl] |= gameBits(pad, now);
          // Start opens the menu from a game
          if (m.start) fire(pad.index, 'start', now, true); else delete held[pad.index + ':start'];
          continue;
        }
        if (mode !== 'menu') continue;
        ['up', 'down', 'left', 'right', 'accept', 'back', 'start'].forEach(function (ev) {
          if (m[ev]) fire(pad.index, ev, now, ev === 'accept' || ev === 'back' || ev === 'start');
          else delete held[pad.index + ':' + ev];
        });
      }
      // (touch split screen's players, web/page/touch-seats.js: the same bits)
      for (var p = 0; p < 4; p++) send(p, bits[p] | (hooks.extra ? hooks.extra(p) | 0 : 0));
      requestAnimationFrame(frame);
    };
    // First press fires at once; a held direction repeats after 380 ms, every 120 ms.
    var fire = function (padIndex, ev, now, once) {
      var key = padIndex + ':' + ev;
      var next = held[key];
      if (next === undefined) {
        held[key] = once ? Infinity : now + 380;
        hooks.menu(ev, padIndex);
      } else if (now >= next) {
        held[key] = now + 120;
        hooks.menu(ev, padIndex);
      }
    };
    window.addEventListener('gamepadconnected', function (e) {
      if (hooks.log) hooks.log('[PAD] connected: ' + e.gamepad.id);
    });
    requestAnimationFrame(frame);
    return { pads: pads };
  };

  return { create: create, gameBits: gameBits, menuHeld: menuHeld, anyHeld: anyHeld, hat: hat, BIT: BIT };
})();
