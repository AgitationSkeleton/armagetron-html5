// web/page/touch-input.js -- TOUCH INPUT: WHICH KEYS ARE HELD, AND WHAT THE
// GAME IS DOING, FOR EVERY TOUCH SURFACE.
//
// The touch surfaces (the pad's buttons, the driving pad, the tap layer, the
// look zone, the phone keyboard) keep only their own gestures. Two things
// they used to keep each for themselves live here instead:
//
//   - THE HELD KEYS. press(owner, key, el) / release(owner) / releaseAll(why).
//     An owner is one finger on one surface ('pad:' + pointerId, ...) and
//     holds at most one key. Keys are counted, so two fingers on one turn
//     hold it until both lift, and a key goes down once and up once. A
//     surface's element shows .aa-down while any owner holds it.
//
//     RELEASING EVERYTHING WHEN THE GAME'S STATE CHANGES IS A BUG FIX, NOT
//     TIDINESS. A player holding a turn when their cycle dies would otherwise
//     have the control go display:none under their thumb, and a pointerup on
//     an element with no box is not guaranteed to arrive -- so ArrowLeft would
//     stay down for ever, from the game's point of view, and steer the next
//     round. Pointer capture does not save this: the specification releases it
//     implicitly on removal from the document, and browsers differ on whether
//     display:none counts.
//
//   - ONE READING OF THE GAME PER TICK. tick() asks the Game module (context,
//     highlighted text field, whether chat is possible) once, and hands the
//     answer to every subscriber. The page calls it every 100 ms: a control
//     that is a tenth of a second late to appear is invisible to a player,
//     and every tap re-reads the context itself, so nothing acts on a stale
//     value.
//
// Plus the surfaces' geometry, as pure functions the tests can call.
//
// No line in this file may start with '#' (emcc's shell preprocessor).
var AATouchInput = (function () {
  'use strict';

  // game: AAGame.create()'s object. log(line): the page's console.
  var create = function (game, log) {
    var owners = new Map();   // owner -> { key, el }
    var counts = new Map();   // key -> owners holding it
    var subscribers = [];

    var elHeld = function (el) {
      var held = false;
      owners.forEach(function (o) { if (o.el === el) held = true; });
      return held;
    };
    // key null: the press shows but sends nothing (the pad's Enter while
    // driving, see the shell).
    var press = function (owner, key, el) {
      if (owners.has(owner)) release(owner);
      owners.set(owner, { key: key, el: el || null });
      if (el) el.classList.add('aa-down');
      if (key === null) return;
      var n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      if (n === 1) game.key('keydown', key);
    };
    var release = function (owner) {
      var o = owners.get(owner);
      if (!o) return false;
      owners.delete(owner);
      if (o.el && !elHeld(o.el)) o.el.classList.remove('aa-down');
      if (o.key === null) return true;
      var n = (counts.get(o.key) || 0) - 1;
      if (n > 0) { counts.set(o.key, n); return true; }
      counts.delete(o.key);
      game.key('keyup', o.key);
      return true;
    };
    var releaseAll = function (why) {
      if (!owners.size) return 0;
      var n = owners.size;
      Array.from(owners.keys()).forEach(release);
      log('[TOUCH] released ' + n + ' held key(s): ' + why);
      return n;
    };

    var tick = function () {
      var state = { context: game.context(), field: game.textField(),
                    chatPossible: game.chatPossible() };
      for (var i = 0; i < subscribers.length; i++) subscribers[i](state);
      return state;
    };

    return {
      press: press, release: release, releaseAll: releaseAll,
      holds: function (owner) { var o = owners.get(owner); return o ? o.key : undefined; },
      held: function (key) { return counts.get(key) || 0; },
      subscribe: function (fn) { subscribers.push(fn); },
      tick: tick,
    };
  };

  // ---- ENTER IS CHAT IN A ROUND ---------------------------------------------
  // The game binds Enter to CHAT during a round (config/default.cfg: KEYBOARD
  // 13 PLAYER_BIND CHAT 1). A mid-round Enter opens the "Say:" line, and every
  // arrow after it types into the chat instead of steering until Escape --
  // probed on 2026-09-06: the turn counters froze after one Enter. So Enter
  // from a touch control follows these rules, all in terms of game.context().

  // The pad's Enter (M7.1): a menu key only. While driving the press shows
  // and nothing is sent. The cross and Esc are untouched: Escape is how a chat
  // line gets closed, and the in-game menu needs it.
  var padSendsEnter = function (context) { return !context.driving; };

  // What a tap on the picture means:
  //   'steering'  the player is driving: the picture is the steering halves
  //   'keyboard'  a text field is highlighted: show or hide the phone keyboard
  //               (Enter there would send the chat line, and folding the
  //               keyboard is what a tap on the picture means on a phone)
  //   'pad-chat'  portrait, in a round with no menu: Enter would open chat,
  //               and the pad's Enter (labelled "Chat" then) is how that is
  //               done, so a stray tap doesn't. Landscape has no pad.
  //               On a server (o.online) with no menu up it is the same in either layout:
  //               joining showed the server's message, and a tap on it (Enter) opened
  //               chat and the phone keyboard. The message goes by itself or with Esc.
  //   'enter'     Enter.
  var tapMeans = function (context, o) {
    if (context.driving) return 'steering';
    if (o.onField) return 'keyboard';
    if ((o.gameboy || o.online) && !context.menu) return 'pad-chat';
    return 'enter';
  };

  // Does Enter open the chat line right now? On a server, in a game
  // (chatPossible: not while connecting, logging in or loading), with no menu
  // up and no cycle of ours alive (crashed, watching, between rounds). The
  // pad's Enter is labelled "Chat" then; in menus and local games it is Enter.
  var enterOpensChat = function (state) {
    return !!state.chatPossible && !state.context.menu && !state.context.cycle;
  };

  // ---- geometry ------------------------------------------------------------
  // rects are DOMRect-shaped: { left, top, width, height }.

  // The driving pad: the brake bar along the bottom (with 6 px of slop above
  // it), and the rest split into left and right halves. A finger's key follows
  // where it IS, so sliding across the middle rocks from one turn to the
  // other without lifting.
  // brakeTop null: no brake bar (Settings > Touch > Brake button: off).
  var driveKeyAt = function (x, y, pad, brakeTop) {
    if (brakeTop !== null && brakeTop !== undefined && y >= brakeTop - 6) return 'ArrowDown';
    return x < pad.left + pad.width / 2 ? 'ArrowLeft' : 'ArrowRight';
  };

  // Looking around: the bottom quarter of the picture looks back (4), the
  // left and right halves above it look left (1) and right (2).
  var lookBitAt = function (x, y, zone) {
    if (y >= zone.top + zone.height * 0.75) return 4;
    return x < zone.left + zone.width / 2 ? 1 : 2;
  };

  // THE SWIPE SCHEME (Settings > Touch > Steering: Swipe). A finger that
  // moves SWIPE_PX sideways turns that way once; the point it turned at is the
  // new start. Carried on the same way it turns again only after twice that
  // (two turns are a U-turn, so an ordinary long flick must stay one turn); a
  // stroke back the other way turns back after SWIPE_PX. A stroke down holds
  // the brake (o.brake: the brake is on in Settings) until the finger lifts or
  // strokes back up. s is the finger's own state, { x, y, brake, dir }, from
  // where it landed; this moves it along.
  // Returns { turn: 'ArrowLeft' | 'ArrowRight' | null, brake }.
  var SWIPE_PX = 36;
  var swipeMove = function (s, x, y, o) {
    var dx = x - s.x, dy = y - s.y, turn = null;
    var dir = dx < 0 ? 'ArrowLeft' : 'ArrowRight';
    var need = dir === s.dir ? 2 * SWIPE_PX : SWIPE_PX;
    if (Math.abs(dx) >= need && Math.abs(dx) > Math.abs(dy)) {
      turn = dir;
      s.dir = dir; s.x = x; s.y = y;
    } else if (o && o.brake && !s.brake && dy >= SWIPE_PX && dy > Math.abs(dx)) {
      s.brake = true; s.x = x; s.y = y;
    } else if (s.brake && -dy >= SWIPE_PX && -dy > Math.abs(dx)) {
      s.brake = false; s.x = x; s.y = y;
    }
    return { turn: turn, brake: !!s.brake };
  };

  // A tap has to mean a tap: Enter commits whatever menu row is selected, so a
  // thumb brushing the glass or a drag must not. 24 px and 700 ms are the
  // usual click-slop shape. Returns null for a tap, or why it is not one.
  var TAP_SLOP_PX = 24, TAP_MS = 700;
  var notATap = function (start, x, y, now) {
    var moved = Math.hypot(x - start.x, y - start.y);
    var held = now - start.t;
    if (moved > TAP_SLOP_PX || held > TAP_MS) {
      return 'moved ' + Math.round(moved) + 'px, held ' + held + 'ms';
    }
    return null;
  };

  return { create: create, padSendsEnter: padSendsEnter, tapMeans: tapMeans,
           enterOpensChat: enterOpensChat, driveKeyAt: driveKeyAt, lookBitAt: lookBitAt, notATap: notATap,
           swipeMove: swipeMove, SWIPE_PX: SWIPE_PX, TAP_SLOP_PX: TAP_SLOP_PX, TAP_MS: TAP_MS };
})();
