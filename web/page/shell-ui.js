// web/page/shell-ui.js -- ARMAGETRON_HTML5'S OWN MENUS.
//
// The page shows these instead of the game's menus (WEB_SHELL 1). The game still
// runs underneath: its menus keep running but draw nothing (src/ui/uMenu.cpp), so
// behind this layer there is only the live arena. Starting a game fades the layer
// out over the game that is already drawing; leaving one fades it back in. No
// page loads in between.
//
// The game is driven only through the aa_web_shell_* exports
// (src/tron/gServerFavorites.cpp):
//   play(1, '') local game, play(2, 'host:port') join, leave(), config('LINE'),
//   state(): 0 starting, 1 at the menus, 2 local game, 3 online.
//
// While this layer is open it owns the keyboard: a capture-phase listener on
// window takes every key before Emscripten's SDL sees it, so a key pressed here
// never also moves the invisible game menu. In a game, Escape opens the pause
// panel here instead of the game's own in-game menu.
//
// ?shell=0 turns all of this off (the game's own menus, as before).
var AAShellUI = (function () {
  'use strict';

  var VIOS = 'play.viosarcade.xyz:4534';
  // The public relay carries players to VIOS only (its BRIDGE_ALLOW_SERVERS), so with
  // it the menu offers no other server. A relay of your own (Settings) brings back
  // the address field.
  var PUBLIC_RELAY = 'wss://armarelay.viosarcade.xyz';
  var onPublicRelay = function () {
    return String(params.get('bridge') || '').replace(/\/+$/, '') === PUBLIC_RELAY;
  };
  var store = (function () { try { return window.localStorage; } catch (e) { return null; } })();
  var get = function (k, d) { var v = store && store.getItem('h5.' + k); return v === null || v === undefined ? d : v; };
  var put = function (k, v) { if (store) store.setItem('h5.' + k, String(v)); };

  // ---- the config lines each setting stands for ------------------------------
  // WASD is added to the arrow keys, not instead of them: A/D turn, S brakes,
  // Q/E glance. Key numbers are SDL key symbols (config/keys_wasd.cfg uses the same).
  var WASD = ['KEYBOARD 97 PLAYER_BIND CYCLE_TURN_LEFT 1', 'KEYBOARD 100 PLAYER_BIND CYCLE_TURN_RIGHT 1',
              'KEYBOARD 115 PLAYER_BIND CYCLE_BRAKE 1', 'KEYBOARD 113 PLAYER_BIND GLANCE_LEFT 1',
              'KEYBOARD 101 PLAYER_BIND GLANCE_RIGHT 1'];
  // The HUD: the game's SHOW_* switches (src/tron/gHud.cpp).
  var HUD_ALL = ['SHOW_SCORE', 'SHOW_SPEED', 'SHOW_RUBBER', 'SHOW_BRAKE', 'SHOW_FASTEST',
                 'SHOW_PING', 'SHOW_FPS', 'SHOW_TIME', 'SHOW_ALIVE'];
  var HUD = {
    full:   ['SHOW_HUD 1'].concat(HUD_ALL.map(function (n) { return n + ' 1'; })),
    simple: ['SHOW_HUD 1'].concat(HUD_ALL.map(function (n) {
              return n + ((n === 'SHOW_SCORE' || n === 'SHOW_ALIVE' || n === 'SHOW_RUBBER') ? ' 1' : ' 0'); })),
    off:    ['SHOW_HUD 0'],
  };
  // The camera: the stock CAMERA_CUSTOM_* / CAMERA_GLANCE_* distances
  // (config/settings_visual.cfg, the same table as web/page/page-config.js) times a factor.
  var CAMERA_BASE = { CAMERA_CUSTOM_BACK: 6, CAMERA_CUSTOM_RISE: 4, CAMERA_CUSTOM_BACK_FROMSPEED: 0.5,
                      CAMERA_CUSTOM_RISE_FROMSPEED: 0.4, CAMERA_GLANCE_BACK: 6, CAMERA_GLANCE_RISE: 4,
                      CAMERA_GLANCE_BACK_FROMSPEED: 0.5, CAMERA_GLANCE_RISE_FROMSPEED: 0.4 };
  var CAMERA = { near: 0.21, normal: 0.32, far: 1 };
  var COLORS = [['Orange', [15, 8, 0]], ['Cyan', [0, 15, 15]], ['Red', [15, 2, 2]], ['Yellow', [15, 15, 0]],
                ['Green', [2, 15, 2]], ['Blue', [3, 6, 15]], ['Magenta', [15, 0, 15]], ['White', [15, 15, 15]]];
  var PRESETS = {
    deathmatch: ['SP_GAME_TYPE 0', 'SP_NUM_AIS 4', 'SP_AUTO_AIS 0', 'SP_LIMIT_TIME 5', 'SP_LIMIT_ROUNDS 1000',
                 'SP_LIMIT_SCORE 25', 'SP_TEAM_MAX_PLAYERS 1', 'RESPAWN_TIME 2', 'RESPAWN_MATCH 1',
                 'CYCLE_INVULNERABLE_TIME 1.5'],
    classic:    ['SP_GAME_TYPE 1', 'SP_NUM_AIS 1', 'SP_AUTO_AIS 1', 'SP_LIMIT_TIME 30', 'SP_LIMIT_ROUNDS 10',
                 'SP_LIMIT_SCORE 100000', 'SP_TEAM_MAX_PLAYERS 10', 'RESPAWN_TIME -1', 'RESPAWN_MATCH 0',
                 'CYCLE_INVULNERABLE_TIME 0'],
  };
  // The arena screen's match choices for each mode: bots (classic's 'auto' adds a
  // bot each time you win, the stock behaviour), the time limit in minutes and the
  // score to win (0 = none). First in each list is the default.
  var MATCH_CHOICES = {
    deathmatch: { bots: [4, 1, 2, 3, 6, 8], time: [5, 3, 10, 20, 30, 0], score: [25, 10, 50, 100, 0] },
    classic:    { bots: ['auto', 1, 2, 3, 4, 6, 8], time: [30, 5, 10, 20, 0], score: [0, 5, 10, 20, 50] },
  };
  // a mode's choices made whole, then its config lines (after PRESETS)
  var matchConfig = function (mode, raw) {
    var ch = MATCH_CHOICES[mode] || MATCH_CHOICES.deathmatch, c = {};
    raw = raw || {};
    ['bots', 'time', 'score'].forEach(function (k) {
      var v = raw[k];
      if (v !== 'auto' && v !== undefined && v !== null && v !== '') v = +v;
      c[k] = ch[k].indexOf(v) >= 0 ? v : ch[k][0];
    });
    return c;
  };
  var matchLines = function (mode, c) {
    var auto = c.bots === 'auto';
    return ['SP_NUM_AIS ' + (auto ? 1 : c.bots), 'SP_AUTO_AIS ' + (auto ? 1 : 0),
            'SP_LIMIT_TIME ' + (c.time || 100000), 'SP_LIMIT_SCORE ' + (c.score || 100000)];
  };
  // ---- local players (split screen) --------------------------------------------
  // VIEWPORT_CONF: 0 one screen, 2 side by side, 3 three (one on top), 5 four.
  // The keyboard is shared: player 1 WASD (+ Q/E glance), player 2 the arrows,
  // player 3 J/L turn, K brake, U/O glance, I back; player 4 numpad 4/6 turn,
  // 5 brake, 8 back. A layout no player uses goes back to its stock bind
  // (config/keys_cursor.cfg, config/default.cfg). Gamepads need none of these:
  // pad k drives player k (web/page/gamepad.js). Key numbers are SDL 1.2's.
  var VIEWPORTS = { 1: 0, 2: 2, 3: 3, 4: 5 };
  var keyLines = function (n) {
    var b = function (key, act, p) { return 'KEYBOARD ' + key + ' PLAYER_BIND ' + act + ' ' + p; };
    var p2 = n >= 2 ? 2 : 1;
    var lines = [b(276, 'CYCLE_TURN_LEFT', p2), b(275, 'CYCLE_TURN_RIGHT', p2), b(274, 'CYCLE_BRAKE', p2)];
    if (n >= 3) {
      lines.push(b(106, 'CYCLE_TURN_LEFT', 3), b(108, 'CYCLE_TURN_RIGHT', 3), b(107, 'CYCLE_BRAKE', 3),
                 b(117, 'GLANCE_LEFT', 3), b(111, 'GLANCE_RIGHT', 3), b(105, 'GLANCE_BACK', 3));
    } else {
      lines.push(b(117, 'CYCLE_TURN_LEFT', 1), b(111, 'CYCLE_TURN_RIGHT', 1), b(108, 'GLANCE_RIGHT', 1),
                 b(107, 'GLANCE_BACK', 1), b(106, 'GLANCE_LEFT', 1), b(105, 'CYCLE_BRAKE', 1));
    }
    if (n >= 4) {
      lines.push(b(260, 'CYCLE_TURN_LEFT', 4), b(262, 'CYCLE_TURN_RIGHT', 4), b(261, 'CYCLE_BRAKE', 4),
                 b(264, 'GLANCE_BACK', 4));
    } else {
      lines.push(b(260, 'LOOK_LEFT', 1), b(262, 'LOOK_RIGHT', 1), b(261, 'MOVE_FORWARD', 1));
    }
    return lines;
  };
  // ---- the split-screen menu ------------------------------------------------------
  // Each local player picks a keyboard layout and a gamepad (either may be none).
  // A layout nobody picked is unbound for the match, so it cannot drive anyone;
  // the one-player keys (keyLines(1)) come back with the next settings.
  var LAYOUTS = {
    wasd:   [[97, 'CYCLE_TURN_LEFT'], [100, 'CYCLE_TURN_RIGHT'], [115, 'CYCLE_BRAKE'],
             [113, 'GLANCE_LEFT'], [101, 'GLANCE_RIGHT']],
    arrows: [[276, 'CYCLE_TURN_LEFT'], [275, 'CYCLE_TURN_RIGHT'], [274, 'CYCLE_BRAKE']],
    ijkl:   [[106, 'CYCLE_TURN_LEFT'], [108, 'CYCLE_TURN_RIGHT'], [107, 'CYCLE_BRAKE'],
             [117, 'GLANCE_LEFT'], [111, 'GLANCE_RIGHT'], [105, 'GLANCE_BACK']],
    numpad: [[260, 'CYCLE_TURN_LEFT'], [262, 'CYCLE_TURN_RIGHT'], [261, 'CYCLE_BRAKE'], [264, 'GLANCE_BACK']],
  };
  // 'touch': the player's own controls over their view (web/page/touch-seats.js)
  var LAYOUT_NAMES = { wasd: 'WASD', arrows: 'Arrows', ijkl: 'IJKL', numpad: 'Numpad', touch: 'Touch screen', none: 'None' };
  var SPLIT_KEYS = ['wasd', 'arrows', 'ijkl', 'numpad'];
  // ---- arenas (web/page/arenas.js): 'random' or a preset, and a size ------------------
  var Arenas = typeof AAArenas !== 'undefined' ? AAArenas : null;
  var ARENA_IDS = ['random'].concat(Arenas ? Arenas.PRESETS.map(function (a) { return a.id; }) : ['grid']);
  var ARENA_SIZES = ['small', 'medium', 'large', 'huge'];
  var SPLIT_CHOICES = { n: [2, 3, 4], mode: ['deathmatch', 'rounds'], bots: [0, 1, 2, 3, 4, 6, 8],
                        teams: ['ffa', 'coop'], time: [3, 5, 10, 20, 0], kills: [10, 25, 50, 0], rounds: [5, 10, 20],
                        arena: ARENA_IDS, size: ARENA_SIZES,
                        side: ['side', 'stack'], seats: ['facing', 'same'], orient: ['auto', 'portrait', 'landscape'] };
  var SPLIT_DEFAULT = { n: 2, mode: 'deathmatch', bots: 2, teams: 'ffa', time: 5, kills: 25, rounds: 10,
                        arena: 'grid', size: 'medium', side: 'side', seats: 'facing', orient: 'auto' };
  // A saved (or half-saved, or edited) setup made whole: every value one of the choices.
  var splitConfig = function (raw) {
    raw = raw || {};
    var c = {};
    for (var k in SPLIT_DEFAULT) {
      var v = raw[k], ok = SPLIT_CHOICES[k];
      if (typeof ok[0] === 'number') v = +v;
      c[k] = ok.indexOf(v) >= 0 ? v : SPLIT_DEFAULT[k];
    }
    var rp = Array.isArray(raw.p) ? raw.p : [];
    c.p = [0, 1, 2, 3].map(function (i) {
      var q = rp[i] || {};
      var keys = q.keys === 'none' || q.keys === 'touch' || LAYOUTS[q.keys] ? q.keys : SPLIT_KEYS[i];
      var pad = +q.pad >= 0 && +q.pad <= 4 && q.pad !== undefined && q.pad !== null ? +q.pad : i + 1;
      var color = +q.color >= 0 && +q.color < COLORS.length ? +q.color : i % COLORS.length;
      return { name: cleanName(q.name) || 'Player ' + (i + 1), color: color, keys: keys, pad: pad };
    });
    return c;
  };
  // What stops a match from starting, in words; empty when it can start.
  var splitProblems = function (c) {
    var out = [], keys = {}, pads = {};
    for (var i = 0; i < c.n; i++) {
      var q = c.p[i], who = 'Player ' + (i + 1);
      if (q.keys === 'none' && !q.pad) out.push(who + ' has no controls.');
      if (q.keys !== 'none' && q.keys !== 'touch') {
        if (keys[q.keys]) out.push(keys[q.keys] + ' and ' + who + ' both use ' + LAYOUT_NAMES[q.keys] + '.');
        else keys[q.keys] = who;
      }
      if (q.pad) {
        if (pads[q.pad]) out.push(pads[q.pad] + ' and ' + who + ' both use gamepad ' + q.pad + '.');
        else pads[q.pad] = who;
      }
    }
    return out;
  };
  // config/default.cfg's own keys for player 2 (Z X W R F and Space): unbound in a
  // split match, so only the layout picked for player 2 drives player 2.
  var STOCK_P2 = [122, 120, 119, 114, 102, 32];
  var splitKeyLines = function (c) {
    var lines = STOCK_P2.map(function (k) { return 'KEYBOARD ' + k + ' PLAYER_BIND NONE 1'; });
    SPLIT_KEYS.forEach(function (name) {
      var owner = 0;
      for (var i = 0; i < c.n && !owner; i++) if (c.p[i].keys === name) owner = i + 1;
      LAYOUTS[name].forEach(function (k) {
        lines.push('KEYBOARD ' + k[0] + ' PLAYER_BIND ' + (owner ? k[1] + ' ' + owner : 'NONE 1'));
      });
    });
    return lines;
  };
  // Touch split screen (web/page/touch-seats.js): the seats and orientation
  // count when a touch player is among the first two of two.
  var splitTouch = function (c) {
    for (var i = 0; i < c.n; i++) if (c.p[i].keys === 'touch') return true;
    return false;
  };
  var splitLayout = function (c) {
    var cv = typeof document !== 'undefined' && document.getElementById('canvas');
    var w = cv && cv.width || 16, h = cv && cv.height || 10;
    var two = c.n === 2 && (c.p[0].keys === 'touch' || c.p[1].keys === 'touch');
    if (typeof AATouchSeats === 'undefined') {
      return { conf: VIEWPORTS[c.n], swap: 0, turn: 0, views: [] };
    }
    // (as ShareDoom: Two views says; with touch, Portrait is one above the other, Landscape
    // as Two views says, Auto as the screen is held now)
    var held = typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
    var stack = c.side === 'stack' || (two && (c.orient === 'portrait' || (c.orient === 'auto' && held)));
    return AATouchSeats.layout(c.n, stack ? 'portrait' : 'landscape', two && c.seats === 'facing', w, h);
  };
  var splitLines = function (c) {
    var lay = splitLayout(c);
    var lines = ['VIEWPORT_CONF ' + lay.conf, 'WEB_VIEWPORT_TURN ' + lay.turn,
                 'WEB_VIEWPORT_SWAP ' + lay.swap].concat(splitKeyLines(c));
    for (var i = 0; i < 4; i++) {
      var q = c.p[i], col = COLORS[q.color][1], p = i + 1;
      lines.push('PLAYER_' + p + ' ' + q.name, 'COLOR_R_' + p + ' ' + col[0], 'COLOR_G_' + p + ' ' + col[1],
                 'COLOR_B_' + p + ' ' + col[2], 'SPECTATOR_MODE_' + p + ' 0');
    }
    return lines;
  };
  var NO_LIMIT = 100000;
  var splitMatchLines = function (c) {
    var dm = c.mode === 'deathmatch';
    return ['SP_GAME_TYPE ' + (dm ? 0 : 1), 'SP_NUM_AIS ' + c.bots, 'SP_AUTO_AIS 0', 'SP_MIN_PLAYERS 0',
            'SP_LIMIT_TIME ' + (c.time || NO_LIMIT),
            'SP_LIMIT_ROUNDS ' + (dm ? 1000 : c.rounds),
            'SP_LIMIT_SCORE ' + (dm ? (c.kills || NO_LIMIT) : NO_LIMIT),
            'SP_TEAM_MAX_PLAYERS ' + (c.teams === 'coop' ? 4 : 1),
            'RESPAWN_TIME ' + (dm ? 2 : -1), 'RESPAWN_MATCH ' + (dm ? 1 : 0),
            'CYCLE_INVULNERABLE_TIME ' + (dm ? 1.5 : 0)];
  };
  // A hosted local game (web/page/lan.js) runs the multiplayer settings, not SP_*.
  var LAN_BOTS = [0, 1, 2, 3, 4, 6];
  var lanMatchLines = function (mode, bots, name) {
    var dm = mode !== 'rounds';
    bots = LAN_BOTS.indexOf(+bots) >= 0 ? +bots : 2;
    var lines = ['TALK_TO_MASTER 0', 'GAME_TYPE ' + (dm ? 0 : 1), 'NUM_AIS ' + bots, 'AUTO_AIS 0', 'MIN_PLAYERS 0',
                 'LIMIT_TIME ' + (dm ? 5 : 30), 'LIMIT_ROUNDS ' + (dm ? 1000 : 10),
                 'LIMIT_SCORE ' + (dm ? 25 : 100000), 'TEAM_MAX_PLAYERS 1',
                 'RESPAWN_TIME ' + (dm ? 2 : -1), 'RESPAWN_MATCH ' + (dm ? 1 : 0),
                 'CYCLE_INVULNERABLE_TIME ' + (dm ? 1.5 : 0)];
    var n = cleanTitle(name);
    if (n) lines.push('SERVER_NAME ' + n);
    return lines;
  };

  // pad k (0-3) -> the player index it drives, -1 for none
  var splitPadMap = function (c) {
    var map = [-1, -1, -1, -1];
    for (var i = c.n - 1; i >= 0; i--) if (c.p[i].pad) map[c.p[i].pad - 1] = i;
    return map;
  };

  // ---- the minimap (src/tron/gHud.cpp) -------------------------------------------
  var MAP_POS = { off: -1, tl: 0, tr: 1, bl: 2, br: 3 };
  var MAP_SIZE = { small: 0.2, medium: 0.28, large: 0.38 };
  // ---- the screensaver: two bots duel, round after round, while we watch ----------
  var SCREENSAVER = ['VIEWPORT_CONF 0', 'SPECTATOR_MODE_1 1', 'SP_GAME_TYPE 1', 'SP_NUM_AIS 2',
                     'SP_AUTO_AIS 0', 'SP_AUTO_IQ 0', 'SP_AI_IQ 100', 'SP_MIN_PLAYERS 0',
                     'SP_LIMIT_TIME 100000', 'SP_LIMIT_ROUNDS 100000', 'SP_LIMIT_SCORE 100000',
                     'SP_TEAM_MAX_PLAYERS 1', 'RESPAWN_TIME -1', 'RESPAWN_MATCH 0',
                     'CYCLE_INVULNERABLE_TIME 0', 'SHOW_HUD 0',
                     'MAP_FILE Anonymous/polygon/regular/square-1.0.1.aamap.xml', 'SP_SIZE_FACTOR -3'];
  // THE TITLE SCREEN'S BACKGROUND: the screensaver's match, four bots, behind the
  // menus, with nothing written over it (no HUD, names over the cycles, chat, kill
  // feed or minimap). The arena changes every BACKDROP_TURN ms (from the next round).
  var BACKDROP = SCREENSAVER.concat(['SP_NUM_AIS 4', 'SPECTATOR_HIDE_TEXT 1', 'FADEOUT_NAME_DELAY 0', 'MINIMAP 0',
                                     'SPECTATOR_AUTO_CAMERA 1', 'WEB_QUIET_CONSOLE 1']);
  var BACKDROP_UNDO = ['FADEOUT_NAME_DELAY 5', 'WEB_QUIET_CONSOLE 0'];      // config/settings_visual.cfg; settingLines() has the rest
  var BACKDROP_TURN = 75000;
  var BACKDROP_SCREENS = { main: 1, settings: 1, split: 1, local: 1, arena: 1, online: 1, host: 1, find: 1, room: 1, scores: 1,
                           joincode: 1, password: 1, servers: 1 };
  var IDLE = { off: 0, '1': 1, '3': 3, '10': 10 };
  var SAVER_BLOCKED = /^(Enter|t|T|b|B|`|~|\^|F2)$/;

  var NO_HINTS = ['CYCLE_TURN_RIGHT', 'CYCLE_TURN_LEFT', 'CYCLE_BRAKE', 'INGAME_MENU', 'TOGGLE_SPECTATOR',
                  'SWITCH_VIEW', 'GLANCE_BACK', 'GLANCE_LEFT', 'GLANCE_RIGHT']
                 .map(function (n) { return n + '_TOOLTIP 0 0 0 0 0'; });

  // A name becomes a config line: letters, digits, spaces and a little
  // punctuation only, no line breaks, at most 16 characters (the game's own limit).
  var cleanName = function (s) {
    return String(s || '').replace(/[^A-Za-z0-9 _\-.!?@#*+=()[\]]/g, '').trim().slice(0, 16);
  };
  // A game's name (a hosted local game): the same, plus apostrophes, up to 24.
  var cleanTitle = function (s) {
    return String(s || '').replace(/\s+/g, ' ').replace(/[^A-Za-z0-9 _\-.!?@#*+=()[\]']/g, '').trim().slice(0, 24);
  };
  var validHost = function (s) { return /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(String(s || '')); };
  var validRelay = function (v) { return /^wss?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?(\/[A-Za-z0-9._~\-\/]*)?$/.test(v); };
  var defaultRelay = function () {
    // A local test server (http://localhost:8000) uses the relay on this machine. The
    // Android app is https://localhost with no port, so it gets the public relay.
    var dev = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.protocol === 'http:';
    return dev ? 'ws://127.0.0.1:8010' : 'wss://armarelay.viosarcade.xyz';
  };

  var params = new URLSearchParams(location.search);
  var enabled = params.get('shell') !== '0';

  // THE RELAY IS CHOSEN BEFORE THE GAME STARTS: web/library_bridge.js reads ?bridge=
  // once. A page opened without one gets the built-in relay (defaultRelay) by
  // reloading once with it, before anything else has loaded.
  if (enabled && !params.get('bridge') && !params.get('nobridge')) {
    var relay = defaultRelay();
    if (relay && validRelay(relay)) {
      params.set('bridge', relay);
      location.replace(location.pathname + '?' + params.toString() + location.hash);
    }
  }

  // ---- the layer ---------------------------------------------------------------
  var create = function (Module) {
    // MEMFS is populated at runtime initialization, before the engine caches its resources.
    var requested = params.get('look');
    var activeLook = requested === 'stock' || requested === 'solid' ? requested : get('look', 'solid');
    if (activeLook !== 'stock' && (enabled || requested === 'solid')) {
      ['models/cycle_body.mod', 'models/cycle_front.mod', 'models/cycle_rear.mod',
       'textures/cycle_body.png', 'textures/cycle_wheel.png', 'textures/floor.png',
       'textures/floor_a.png', 'textures/floor_b.png',
       'textures/dir_wall.png', 'textures/shadow.png', 'textures/rim_wall.png'].forEach(function (path) {
        var file = '/data/' + path;
        var asset = file.replace(/([^/]+)$/, 'solid_$1').replace('/models/solid_cycle_', '/models/solid_');
        Module.FS.writeFile(file, Module.FS.readFile(asset));
        // SDL_image uses the browser's decoded canvas for preloaded PNGs.
        if (typeof Browser !== 'undefined' && Browser.preloadedImages[asset]) {
          Browser.preloadedImages[file] = Browser.preloadedImages[asset];
        }
      });
    }
    var root = document.getElementById('h5shell');
    if (!enabled || !root) { if (root) root.remove(); return null; }
    var $ = function (id) { return document.getElementById(id); };
    var call = function (name, types, args) {
      try { return Module.ccall(name, types === 'number' ? 'number' : null, types === 'number' ? [] : types, args || []); }
      catch (e) { return null; }
    };
    var state = function () { var f = Module['_aa_web_shell_state']; return f ? f() : -1; };
    var config = function (lines) { lines.forEach(function (l) { call('aa_web_shell_config', ['string'], [l]); }); };
    // The page's own view of the game: which kind of game runs. 'bg' is the title
    // screen's bot match, which counts as being at the menus; 'saver' the
    // screensaver; 'real' anything a player started. pendingKind is the kind of
    // the start asked for and not seen yet (aa_web_shell_games counts starts).
    var games = function () { var f = Module['_aa_web_shell_games']; return f ? f() : 0; };
    var running = null, pendingKind = null, lastGames = -1;
    // a start seen (the count went up) whose game has not been seen running yet: the drop to
    // the menus that came with it is the old game leaving, not the new one ending
    var freshStart = false;
    var play = function (kind, mode, target) {
      pendingKind = kind;
      call('aa_web_shell_play', ['number', 'string'], [mode, target || '']);
    };
    // A local start from the title screen's match: the match winds down first, so
    // "Starting..." covers it until the new game is there (tick).
    var starting = false;
    var showStart = function () {
      if (running === 'bg' && state() >= 2) {
        starting = true;
        $('h5joining').textContent = 'Starting\u2026';
        show('connecting');
      } else show('none');
    };
    var atMenus = function () { var s = state(); return s === 1 || (s >= 2 && running === 'bg' && !pendingKind); };
    var inGame = function () { return lastState >= 2 && running !== 'bg'; };

    // ---- arenas --------------------------------------------------------------------
    // A random arena that was not written yet would name a missing file in a saved
    // MAP_FILE, so one is written now; presets are written when first used.
    if (Arenas) { try { Arenas.write(Module.FS, Arenas.build('random')); } catch (e) { /* no FS yet */ } }
    var arenaReady = function (arena) { if (Arenas) Arenas.write(Module.FS, arena); return arena; };
    var arenaLines = function (arena, size, hosted) { return Arenas ? Arenas.lines(arenaReady(arena), size, hosted) : []; };
    var arenaBuild = function (id) { return Arenas ? Arenas.build(id) : null; };

    var screen = 'main';      // main | settings | pause | connecting | engine
    var lastState = -1;
    var applied = false;
    var joinStarted = 0;
    var joinGaveUp = 0;       // a join given up: the engine needs a moment to drop it before the backdrop

    var paused = false;
    var show = function (name) {
      screen = name;
      // an offline game stops while its menu (or settings from it) is open
      var wantPause = (name === 'pause' || name === 'settings') && state() === 2 && running !== 'bg';
      if (wantPause !== paused) { paused = wantPause; call('aa_web_shell_pause', ['number'], [wantPause ? 1 : 0]); }
      if (name === 'pause' && typeof pauseNote === 'function') pauseNote();
      var pt = document.querySelector('#h5shell .h5-screen[data-name="pause"] .h5-title');
      if (pt) pt.textContent = saver ? 'SCREENSAVER' : 'MENU';
      var lb = document.querySelector('#h5shell button[data-act="leave"]');
      if (lb) lb.textContent = saver ? 'END SCREENSAVER' : 'LEAVE GAME';
      root.dataset.screen = name;
      root.classList.toggle('h5-hidden', name === 'none' || name === 'engine');
      $('h5engine').hidden = name !== 'engine';
      var first = root.querySelector('.h5-screen[data-name="' + name + '"] .h5-focus');
      // never pop a phone's keyboard by focusing a text box the player didn't tap
      var typing = first && first.tagName === 'INPUT' && /^(text|password|search)$/i.test(first.type);
      var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      if (first && !(typing && coarse)) first.focus();
    };
    var status = function (text, warn) { var s = $('h5status'); s.textContent = text || ''; s.classList.toggle('h5-warn', !!warn); };

    // ---- the look ----------------------------------------------------------------
    // solid (the default) or stock: the engine lines come from AAPageConfig.LOOKS,
    // and solid also turns on the print pass (web/page/film-fx.js, window.AA_FILM).
    // ?fx=0 keeps the print pass off whatever the look. Anything saved that isn't
    // 'stock' (an older 'lumen' or 'gridline') is solid.
    var look = function () { var v = activeLook; return v === 'stock' ? 'stock' : 'solid'; };
    var lookLines = function () {
      var L = (typeof AAPageConfig !== 'undefined' && AAPageConfig.LOOKS) || {};
      return (L[look()] || []).slice();
    };
    var film = function () {
      if (window.AA_FILM) window.AA_FILM.enable(look() === 'solid' && params.get('fx') !== '0');
    };
    film();

    // ---- settings ------------------------------------------------------------
    var settingLines = function () {
      var lines = WASD.concat(NO_HINTS);
      var name = cleanName(get('name', ''));
      if (name) lines.push('PLAYER_1 ' + name);
      var col = COLORS[+get('color', 0)] || COLORS[0];
      lines.push('COLOR_R_1 ' + col[1][0], 'COLOR_G_1 ' + col[1][1], 'COLOR_B_1 ' + col[1][2]);
      lines = lines.concat(HUD[get('hud', 'simple')] || HUD.simple);
      lines = lines.concat(lookLines());
      var f = CAMERA[get('cam', 'normal')] || CAMERA.normal;
      var low = look() === 'solid' && f < 1;
      if (look() === 'stock') f = f === CAMERA.near ? 0.55 : f === CAMERA.normal ? 0.8 : 1;
      for (var k in CAMERA_BASE) {
        var scale = low && k.indexOf('RISE') !== -1 ? f * 0.45 : f;
        if (low && k.indexOf('GLANCE') !== -1) scale *= .79;
        lines.push(k + ' ' + Math.round(CAMERA_BASE[k] * scale * 1e4) / 1e4);
      }
      lines.push('CAMERA_CUSTOM_PITCH ' + (low ? -0.24 : -0.58),
                 'CAMERA_GLANCE_PITCH ' + (low ? -0.24 : -0.58));
      // local players: one view and the one-player keys, or the split-screen setup
      if (splitOn) {
        lines = lines.concat(splitLines(splitCfg()));
      } else {
        lines.push('VIEWPORT_CONF 0', 'WEB_VIEWPORT_TURN 0', 'WEB_VIEWPORT_SWAP 0');
        lines = lines.concat(keyLines(1));
        // a watcher stays one: settings applied during the screensaver or the title
        // screen's match must not put player 1 into it at the next round
        lines.push('SPECTATOR_MODE_1 ' + (saver || backdrop ? 1 : 0));
      }
      // the mouse: middle button first/third person, the wheel camera distance
      var mk = Module['_aa_web_mouse_key'];
      if (mk && mk(2) > 0) {
        lines.push('KEYBOARD ' + mk(2) + ' PLAYER_BIND WEB_FIRST_PERSON 1',
                   'KEYBOARD ' + mk(4) + ' PLAYER_BIND WEB_CAMERA_CLOSER 1',
                   'KEYBOARD ' + mk(5) + ' PLAYER_BIND WEB_CAMERA_FARTHER 1');
      }
      lines = lines.concat(mapLines());
      lines.push('FILM_MUSIC_CUES ' + (get('cues', 'on') === 'on' ? 1 : 0));
      // the camera moves around a wall in its way instead of flattening it: after a
      // crash the watching camera (not the smart one, which never lowers walls)
      // flattened arena walls, and they looked gone
      lines.push('CAMERA_VISIBILITY_LOWER_WALL 0');
      lines.push('WEB_QUIET_CONSOLE ' + (backdrop ? 1 : 0));   // (BACKDROP; saved, so always set)
      lines.push('WEB_CONSOLE_HIDDEN 1');   // console lines only while it is open (~); src/render/rConsoleGraph.cpp
      lines.push('CONSOLE_LADDER_LOG 1');      // (the score board reads kills and deaths from it)
      lines.push('SPECTATOR_AUTO_CAMERA ' + (get('autocam', 'auto') === 'auto' ? 1 : 0),
                 'SPECTATOR_HIDE_TEXT ' + (get('spectext', 'hide') === 'hide' ? 1 : 0));
      return lines;
    };
    // ---- split screen ----------------------------------------------------------
    // Saved as h5.split (JSON). Player 1's name and colour are the ones in Settings.
    var splitOn = false;
    // touch players' controls (web/page/touch-seats.js); their bits go out with the
    // gamepads' (gamepad.js extra), or straight to the engine where there are none
    var padsUp = false;
    var seats = typeof AATouchSeats !== 'undefined' ? AATouchSeats.create({
      send: function (p, bits) { if (!padsUp) call('aa_web_pad', ['number', 'number'], [p, bits]); },
      pause: function () { if (screen === 'none' && inGame()) show('pause'); },
      brake: function () { return get('tbrake', 'on') !== 'off'; },
      log: function (l) { console.log(l); },
    }) : { show: function () {}, stop: function () {}, releaseAll: function () {}, bits: function () { return 0; } };
    // up while a split match with touch players is played (not paused, not at the menus)
    var seatsUpdate = function (s) {
      if (!splitOn || s < 2 || !inGame() || screen !== 'none') { seats.show(null); return; }
      var c = splitCfg(), lay = splitLayout(c), specs = [];
      for (var i = 0; i < c.n; i++) {
        if (c.p[i].keys !== 'touch' || !lay.views[i]) continue;
        var col = COLORS[c.p[i].color][1];
        specs.push({ player: i, view: lay.views[i], turned: lay.views[i].turned, name: c.p[i].name,
                     color: 'rgb(' + col.map(function (x) { return Math.round(x * 17); }).join(',') + ')' });
      }
      seats.show(specs);
    };
    var padMap = [0, 0, 0, 0];          // one player: every pad drives player 1
    var splitCfg = function () {
      var raw;
      try { raw = JSON.parse(get('split', '{}')); } catch (e) { raw = {}; }
      raw = raw || {};
      raw.p = Array.isArray(raw.p) ? raw.p : [];
      raw.p[0] = Object.assign({}, raw.p[0], { name: get('name', '') || 'Player 1', color: +get('color', 0) });
      return splitConfig(raw);
    };
    var SPLIT_LABELS = {
      mode: { deathmatch: 'Deathmatch (respawn)', rounds: 'Rounds (last one standing)' },
      teams: { ffa: 'Free for all', coop: 'Players vs bots' },
    };
    var SPLIT_FIELDS = ['n', 'mode', 'bots', 'teams', 'time', 'kills', 'rounds', 'arena', 'size', 'side', 'seats', 'orient'];
    SPLIT_LABELS.side = { side: 'Side by side', stack: 'Top and bottom' };
    SPLIT_LABELS.seats = { facing: 'Facing', same: 'Same way' };
    SPLIT_LABELS.orient = { auto: 'Auto', portrait: 'Portrait', landscape: 'Landscape' };
    // a touch screen: Touch screen is a player's choice of controls
    var touchScreen = function () {
      return document.documentElement.classList.contains('aa-touchcap') ||
             (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
    };
    var connectedPads = function () {
      var raw = navigator.getGamepads ? navigator.getGamepads() || [] : [];
      return Array.prototype.filter.call(raw, function (p) { return p && p.connected !== false; });
    };
    var arenaName = function (id) {
      if (id === 'random') return 'Random';
      var a = Arenas && Arenas.PRESETS.filter(function (q) { return q.id === id; })[0];
      return a ? a.name : id;
    };
    var fillChoice = function (id, key, label) {
      var sel = $(id);
      if (!sel.options.length) SPLIT_CHOICES[key].forEach(function (v) { sel.add(new Option(label(v), v)); });
    };
    // ---- the screen, as ShareDoom's: how many players; each player's controller, name
    // and colour; the match; then how two views sit. A controller is one thing: a
    // keyboard layout, a gamepad or the touch screen (stored as keys + pad).
    var GAMEPAD_IDS = ['pad1', 'pad2', 'pad3', 'pad4'];
    var controllerOf = function (q) {
      if (q.keys === 'touch') return 'touch';
      if (q.keys !== 'none' && LAYOUTS[q.keys]) return q.keys;
      return q.pad ? 'pad' + q.pad : 'wasd';
    };
    var controllerSet = function (q, v) {
      if (/^pad[1-4]$/.test(v)) { q.keys = 'none'; q.pad = +v.slice(3); }
      else { q.keys = v; q.pad = 0; }
    };
    var controllerOptions = function (sel, current) {
      var pads = connectedPads();
      var label = function (v) {
        if (v === 'touch') return 'Touch screen';
        if (/^pad/.test(v)) {
          var k = +v.slice(3) - 1;
          return 'Gamepad ' + (k + 1) + (pads.some(function (p) { return p.index === k; }) ? '' : ' (none)');
        }
        return 'Keyboard: ' + LAYOUT_NAMES[v];
      };
      var keys = SPLIT_KEYS.slice(), list;
      // (on a touch screen the touch screen first; keyboards everywhere, a phone can have one)
      if (touchScreen()) list = ['touch'].concat(GAMEPAD_IDS, keys);
      else list = keys.concat(GAMEPAD_IDS, current === 'touch' ? ['touch'] : []);
      sel.innerHTML = '';
      list.forEach(function (v) { sel.add(new Option(label(v), v)); });
      sel.value = current;
    };
    var fillSplit = function () {
      // never saved: the gamepads plugged in first, then the touch screen (on one), else
      // the keyboard layouts
      if (get('split', '') === '') {
        var first = splitCfg(), pads = connectedPads().length;
        first.p.forEach(function (q, i) {
          if (i < pads) controllerSet(q, GAMEPAD_IDS[i]);
          else if (touchScreen()) controllerSet(q, 'touch');
          else controllerSet(q, SPLIT_KEYS[i - pads] || 'none');
        });
        put('split', JSON.stringify(first));
      }
      var c = splitCfg();
      fillChoice('h5sp-n', 'n', function (v) { return v + ' players'; });
      fillChoice('h5sp-mode', 'mode', function (v) { return SPLIT_LABELS.mode[v]; });
      fillChoice('h5sp-bots', 'bots', String);
      fillChoice('h5sp-teams', 'teams', function (v) { return SPLIT_LABELS.teams[v]; });
      fillChoice('h5sp-time', 'time', function (v) { return v ? v + ' min' : 'None'; });
      fillChoice('h5sp-kills', 'kills', function (v) { return v ? String(v) : 'None'; });
      fillChoice('h5sp-rounds', 'rounds', String);
      fillChoice('h5sp-arena', 'arena', arenaName);
      fillChoice('h5sp-size', 'size', function (v) { return Arenas ? Arenas.SIZE_NAMES[v] : v; });
      fillChoice('h5sp-side', 'side', function (v) { return SPLIT_LABELS.side[v]; });
      fillChoice('h5sp-seats', 'seats', function (v) { return SPLIT_LABELS.seats[v]; });
      fillChoice('h5sp-orient', 'orient', function (v) { return SPLIT_LABELS.orient[v]; });
      SPLIT_FIELDS.forEach(function (k) { $('h5sp-' + k).value = String(c[k]); });
      var rows = $('h5sp-rows');
      if (!rows.children.length) {
        for (var i = 1; i <= 4; i++) {
          var block = document.createElement('div');
          block.className = 'h5-sp-player';
          block.dataset.p = i;
          block.innerHTML = '<h3 class="h5-sp-h">PLAYER ' + i + '</h3><div class="h5-grid h5-sp-match">' +
            '<label>Controller <select id="h5sp-ctl-' + i + '"></select></label>' +
            '<label>Name <input id="h5sp-name-' + i + '" type="text" maxlength="16" spellcheck="false" autocomplete="off"></label>' +
            '<label>Colour <select id="h5sp-color-' + i + '"></select></label></div>';
          rows.appendChild(block);
          var cs = $('h5sp-color-' + i);
          COLORS.forEach(function (col, j) { cs.add(new Option(col[0], j)); });
          $('h5sp-ctl-' + i).addEventListener('change', splitShowRows);
        }
      }
      for (var p = 1; p <= 4; p++) {
        var q = c.p[p - 1];
        controllerOptions($('h5sp-ctl-' + p), controllerOf(q));
        $('h5sp-name-' + p).value = q.name;
        $('h5sp-color-' + p).value = String(q.color);
      }
      splitShowRows();
      $('h5spstatus').textContent = '';
    };
    // (a gamepad plugged in or out while the screen is up: its "(none)" comes and goes)
    ['gamepadconnected', 'gamepaddisconnected'].forEach(function (ev) {
      window.addEventListener(ev, function () {
        if (screen !== 'split') return;
        for (var p = 1; p <= 4; p++) { var sel = $('h5sp-ctl-' + p); controllerOptions(sel, sel.value); }
      });
    });
    var splitShowRows = function () {
      var n = +$('h5sp-n').value, dm = $('h5sp-mode').value === 'deathmatch';
      Array.prototype.forEach.call($('h5sp-rows').children, function (r) { r.hidden = +r.dataset.p > n; });
      $('h5sp-kills').closest('label').hidden = !dm;
      $('h5sp-rounds').closest('label').hidden = dm;
      var two = n === 2, touch2 = two && ($('h5sp-ctl-1').value === 'touch' || $('h5sp-ctl-2').value === 'touch');
      $('h5sp-views').hidden = !two;
      $('h5sp-seats').closest('label').hidden = !touch2;
      $('h5sp-orient').closest('label').hidden = !touch2;
    };
    var readSplit = function () {
      var raw = {};
      SPLIT_FIELDS.forEach(function (k) { raw[k] = $('h5sp-' + k).value; });
      raw.p = [1, 2, 3, 4].map(function (i) {
        var q = { name: $('h5sp-name-' + i).value, color: $('h5sp-color-' + i).value };
        controllerSet(q, $('h5sp-ctl-' + i).value);
        return q;
      });
      var c = splitConfig(raw);
      // player 1's name and colour are the Settings ones
      put('name', cleanName(raw.p[0].name));
      put('color', c.p[0].color);
      put('split', JSON.stringify(c));
      return splitCfg();
    };
    var startSplit = function () {
      var c = readSplit();
      var problems = splitProblems(c);
      $('h5spstatus').classList.toggle('h5-warn', problems.length > 0);
      $('h5spstatus').textContent = problems[0] || '';
      if (problems.length) return;
      if (!atMenus()) return;
      if (saver) endSaver();
      leaveBackdrop();
      splitOn = true;
      padMap = splitPadMap(c);
      // touch players: the device held the way the match is laid out (a phone flat
      // between two players must not turn round), where it can be
      if (splitTouch(c) && window.AA_HOLD_ORIENTATION) {
        var lay = splitLayout(c);
        window.AA_HOLD_ORIENTATION(c.n === 2 && c.orient !== 'auto' ? c.orient
                                   : (window.innerHeight > window.innerWidth ? 'portrait' : 'landscape'));
      }
      config(settingLines());
      config(splitMatchLines(c));
      var sa = arenaBuild(c.arena);
      if (sa) config(arenaLines(sa, c.size));
      call('aa_web_save_config', [], []);
      play('real', 1);
      console.log('[SPLIT] ' + c.n + ' players, ' + c.mode + ', ' + c.bots + ' bots, pads ' + padMap.join(','));
      status('');
      showStart();
    };
    var endSplit = function () {
      if (!splitOn) return;
      splitOn = false;
      padMap = [0, 0, 0, 0];
      seats.stop();
      if (window.AA_HOLD_ORIENTATION) window.AA_HOLD_ORIENTATION(null);
      config(settingLines());
    };
    var mapLines = function () {
      var pos = MAP_POS[get('map', 'off')];
      if (pos === undefined) pos = -1;
      return pos < 0 ? ['MINIMAP 0'] : ['MINIMAP 1', 'MINIMAP_POS ' + pos,
                                        'MINIMAP_SIZE ' + (MAP_SIZE[get('mapsize', 'medium')] || MAP_SIZE.medium)];
    };
    var fillSettings = function () {
      $('h5name').value = get('name', '');
      var sel = $('h5color');
      if (!sel.options.length) COLORS.forEach(function (c, i) { sel.add(new Option(c[0], i)); });
      sel.value = get('color', 0);
      $('h5hud').value = get('hud', 'simple');
      $('h5look').value = look();
      $('h5cam').value = get('cam', 'normal');
      $('h5map').value = get('map', 'off');
      $('h5mapsize').value = get('mapsize', 'medium');
      $('h5idle').value = get('idle', 'off');
      $('h5titlebg').value = get('titlebg', 'live');
      $('h5cues').value = get('cues', 'on');
      $('h5autocam').value = get('autocam', 'auto');
      $('h5spectext').value = get('spectext', 'hide');
      // Settings > Touch (web/page/touch-prefs.js has the keys and defaults)
      var tp = typeof AATouchPrefs !== 'undefined' ? AATouchPrefs.load(store) : null;
      Array.prototype.forEach.call(root.querySelectorAll('[data-touch]'), function (sel) {
        if (tp) sel.value = tp[sel.dataset.touch];
      });
    };
    var saveSettings = function () {
      put('name', cleanName($('h5name').value));
      put('color', $('h5color').value);
      put('hud', $('h5hud').value);
      put('look', $('h5look').value);
      var changedLook = look() !== $('h5look').value;
      if (changedLook) params.delete('look');
      put('cam', $('h5cam').value);
      put('map', $('h5map').value);
      if ($('h5map').value !== 'off') put('mapLast', $('h5map').value);
      put('mapsize', $('h5mapsize').value);
      put('idle', $('h5idle').value);
      put('titlebg', $('h5titlebg').value);
      put('cues', $('h5cues').value);
      if (!backdropWanted()) leaveBackdrop(true);
      put('autocam', $('h5autocam').value);
      put('spectext', $('h5spectext').value);
      config(settingLines());
      film();
      call('aa_web_save_config', [], []);
      if (changedLook) {
        location.replace(location.pathname + '?' + params.toString());  // the look needs a fresh start
        return;
      }
      show(inGame() ? 'pause' : 'main');
    };

    // ---- actions ---------------------------------------------------------------
    var saver = false;
    var playLocal = function (preset, arena, size, match) {
      if (!atMenus()) return;
      if (saver) endSaver();
      leaveBackdrop();
      endSplit();
      config(settingLines());
      config(PRESETS[preset] || PRESETS.deathmatch);
      if (match) config(matchLines(preset, match));
      startScoring(preset, arena ? arena.id : 'grid', match ? (match.bots === 'auto' ? 1 : match.bots) : 4);
      config(arenaLines(arena || arenaBuild('grid') || { path: Arenas ? Arenas.STOCK : '' }, size || 'medium'));
      var fromBg = running === 'bg';
      play('real', 1);
      console.log('[SHELL] ' + preset + ' on ' + (arena ? arena.id + (arena.seed !== undefined ? ' ' + arena.seed : '') : 'grid') + ', ' + (size || 'medium'));
      status('');
      if (fromBg) { running = 'bg'; showStart(); } else show('none');
    };

    // ---- the arena screen: a mode asks for its arena and size before it starts --------
    var arenaMode = 'deathmatch', arenaPick = null;
    var ARENA_TITLES = { deathmatch: 'DEATHMATCH', classic: 'CLASSIC' };
    var showArena = function (mode) {
      arenaMode = mode;
      $('h5arena-title').textContent = ARENA_TITLES[mode] || 'PLAY';
      var sel = $('h5arena-map'), sz = $('h5arena-size');
      if (!sel.options.length) {
        ARENA_IDS.forEach(function (id) { sel.add(new Option(arenaName(id), id)); });
        ARENA_SIZES.forEach(function (s) { sz.add(new Option(Arenas ? Arenas.SIZE_NAMES[s] : s, s)); });
      }
      var id = get('arena', 'random');
      sel.value = ARENA_IDS.indexOf(id) >= 0 ? id : 'random';
      sz.value = ARENA_SIZES.indexOf(get('arenaSize', 'medium')) >= 0 ? get('arenaSize', 'medium') : 'medium';
      var m = matchConfig(mode, (function () { try { return JSON.parse(get('match.' + mode, '{}')); } catch (e) { return {}; } })());
      var ch = MATCH_CHOICES[mode] || MATCH_CHOICES.deathmatch;
      var fill = function (id, list, label) {
        var s = $(id);
        s.innerHTML = '';
        list.forEach(function (v) { s.add(new Option(label(v), v)); });
      };
      fill('h5arena-bots', ch.bots, function (v) { return v === 'auto' ? 'Auto (one more each win)' : String(v); });
      fill('h5arena-time', ch.time, function (v) { return v ? v + ' min' : 'None'; });
      fill('h5arena-score', ch.score, function (v) { return v ? String(v) : 'None'; });
      $('h5arena-scorelabel').firstChild.nodeValue = mode === 'classic' ? 'Points to win ' : 'Kills to win ';
      $('h5arena-bots').value = String(m.bots);
      $('h5arena-time').value = String(m.time);
      $('h5arena-score').value = String(m.score);
      arenaPick = null;
      arenaShow();
      show('arena');
    };
    // the picture and the words for the arena chosen; a random one is rolled here,
    // so the game is played on the one in the picture
    var arenaShow = function (reroll) {
      var id = $('h5arena-map').value;
      if (!arenaPick || reroll || arenaPick.id !== id) arenaPick = arenaBuild(id);
      var desc = id === 'random' ? 'A new layout every game.'
        : ((Arenas && Arenas.PRESETS.filter(function (q) { return q.id === id; })[0]) || {}).desc || '';
      $('h5arena-desc').textContent = desc;
      $('h5arena-preview').innerHTML = arenaPick && Arenas ? Arenas.preview(arenaPick) : '';
      $('h5arena-reroll').hidden = id !== 'random';
    };
    var arenaMatch = function () {
      return matchConfig(arenaMode, { bots: $('h5arena-bots').value, time: $('h5arena-time').value, score: $('h5arena-score').value });
    };
    var saveArena = function () {
      put('arena', $('h5arena-map').value);
      put('arenaSize', $('h5arena-size').value);
      put('match.' + arenaMode, JSON.stringify(arenaMatch()));
    };
    var startArena = function () {
      saveArena();
      playLocal(arenaMode, arenaPick || arenaBuild($('h5arena-map').value), $('h5arena-size').value, arenaMatch());
    };

    var join = function (target) {
      if (!atMenus()) return;
      if (saver) endSaver();
      endSplit();
      if (!params.get('bridge')) { status('No relay.', true); return; }
      if (!validHost(target)) { status('Enter a host or host:port.', true); return; }
      if (target.indexOf(':') < 0) target += ':4534';
      if (onPublicRelay() && target.toLowerCase() !== VIOS) { status('The public relay only joins ' + VIOS + '.', true); return; }
      put('lastHost', target);
      leaveBackdrop();
      play('real', 2, target);
      joinStarted = Date.now();
      $('h5joining').textContent = 'Joining ' + target + '...';
      show('connecting');
    };
    var leave = function () { call('aa_web_shell_leave', [], []); show('main'); };

    // ---- local games: Wi-Fi lobbies and Bluetooth (web/page/lan.js) ---------------
    var Lan = typeof AALan !== 'undefined' ? AALan : null;
    var lanStatus = function (text, warn) {
      var s = $('h5lanstatus');
      s.textContent = text || '';
      s.classList.toggle('h5-warn', !!warn);
    };
    var lanName = function () {
      return cleanTitle($('h5lan-name').value) || cleanTitle((cleanName(get('name', '')) || 'Player') + "'s game");
    };
    var lanListTimer = null;
    var direct = function () { return !!(Lan && Lan.udpAvailable()); };   // the apps: real UDP, no relay
    var refreshLanList = function () {
      if (!Lan || screen !== 'local') return;
      (direct() ? Lan.listUdp() : Lan.listWifi(params.get('bridge'))).then(function (list) {
        if (screen !== 'local') return;
        var box = $('h5lan-list');
        box.innerHTML = '';
        if (!list.length) {
          var none = document.createElement('p');
          none.className = 'h5-lan-empty';
          none.textContent = 'No games found.';
          box.appendChild(none);
        }
        list.forEach(function (g) {
          var btn = document.createElement('button');
          btn.dataset.act = 'lan-join';
          if (g.ip) { btn.dataset.ip = g.ip; btn.dataset.port = g.port; } else btn.dataset.code = g.code;
          btn.textContent = (g.name || g.ip) + '  \u00b7  ' + g.players + (g.players === 1 ? ' player' : ' players') + '  \u00b7  ' + (g.ip ? g.ip : g.code);
          box.appendChild(btn);
        });
      }).catch(function (e) { if (screen === 'local') lanStatus(e.message, true); });
    };
    var showLocal = function () {
      if (!$('h5lan-name').value) $('h5lan-name').value = get('lanName', '');
      $('h5lan-mode').value = get('lanMode', 'deathmatch');
      $('h5lan-bots').value = get('lanBots', '2');
      var la = $('h5lan-arena'), ls = $('h5lan-size');
      if (!la.options.length) {
        ARENA_IDS.forEach(function (id) { la.add(new Option(id === 'random' ? 'Random preset' : arenaName(id), id)); });
        ARENA_SIZES.forEach(function (s) { ls.add(new Option(Arenas ? Arenas.SIZE_NAMES[s] : s, s)); });
      }
      la.value = ARENA_IDS.indexOf(get('lanArena', 'grid')) >= 0 ? get('lanArena', 'grid') : 'grid';
      ls.value = ARENA_SIZES.indexOf(get('lanSize', 'medium')) >= 0 ? get('lanSize', 'medium') : 'medium';
      root.classList.toggle('h5-has-bt', !!(Lan && Lan.btAvailable()));
      var codeBox = $('h5lan-code');
      codeBox.placeholder = direct() ? 'ADDRESS' : 'ROOM CODE';
      codeBox.maxLength = direct() ? 21 : 4;
      codeBox.classList.toggle('h5-addr', direct());
      $('h5bt-list').innerHTML = '';
      lanStatus('');
      show('local');
      refreshLanList();
      clearInterval(lanListTimer);
      lanListTimer = setInterval(function () { if (screen === 'local') refreshLanList(); else clearInterval(lanListTimer); }, 4000);
    };
    var saveLan = function () {
      put('lanName', cleanTitle($('h5lan-name').value));
      put('lanMode', $('h5lan-mode').value);
      put('lanBots', $('h5lan-bots').value);
      put('lanArena', $('h5lan-arena').value);
      put('lanSize', $('h5lan-size').value);
    };
    var hostLan = function (how) {
      if (!Lan || !atMenus()) return;
      saveLan();
      if (saver) endSaver();
      endSplit();
      var name = lanName();
      lanStatus('Hosting...');
      var started = how === 'bt' ? Lan.btHost(name) : direct() ? Lan.hostUdp(name) : Lan.hostWifi(params.get('bridge'), name);
      started.then(function () {
        leaveBackdrop();
        config(settingLines());
        config(lanMatchLines($('h5lan-mode').value, $('h5lan-bots').value, name));
        // a hosted game: presets only (each phone has the same files); random picks one
        var id = $('h5lan-arena').value;
        if (id === 'random') id = ARENA_IDS[1 + Math.floor(Math.random() * (ARENA_IDS.length - 1))];
        var la = arenaBuild(id);
        if (la) config(arenaLines(la, $('h5lan-size').value, true));
        play('real', 3);
        var hosting = true;
        console.log('[SHELL] hosting a local game over ' + (how === 'bt' ? 'Bluetooth' : Lan.kind() === 'udp' ? 'Wi-Fi (direct, port ' + Lan.udpInfo().port + ')' : 'Wi-Fi') + (Lan.code() ? ', room ' + Lan.code() : ''));
        lanStatus('');
        status('');
        if (hosting) showStart();
      }).catch(function (e) { lanStatus(e.message, true); });
    };
    var joinLan = function (linking) {
      if (!Lan || !atMenus()) return;
      if (saver) endSaver();
      endSplit();
      lanStatus('Connecting...');
      linking.then(function () {
        leaveBackdrop();
        config(settingLines());
        // the host's arena is one of the presets: this phone writes them all
        if (Arenas) Arenas.PRESETS.forEach(function (a) { arenaReady(arenaBuild(a.id)); });
        play('real', 2, Lan.HOST);
        joinStarted = Date.now();
        $('h5joining').textContent = 'Joining ' + (Lan.code() || 'the game') + '...';
        lanStatus('');
        show('connecting');
      }).catch(function (e) { lanStatus(e.message, true); });
    };
    var findBt = function () {
      if (!Lan) return;
      $('h5bt-list').innerHTML = '';
      lanStatus(Lan.btScan() ? 'Searching...' : 'No Bluetooth.', !Lan.btAvailable());
    };
    if (Lan) {
      Lan.on('devices', function (list) {
        if (screen !== 'local') return;
        var box = $('h5bt-list');
        box.innerHTML = '';
        list.forEach(function (d) {
          var btn = document.createElement('button');
          btn.dataset.act = 'bt-join';
          btn.dataset.address = d.address;
          btn.textContent = d.name;
          box.appendChild(btn);
        });
      });
      Lan.on('scandone', function (list) { if (screen === 'local') lanStatus(list.length ? 'Pick the host.' : 'No phones found.'); });
    }
    // the pause menu says what a hosted game is
    var pauseNote = function () {
      var n = $('h5pausenote');
      if (!n) return;
      if (Lan && Lan.mode() === 'host') {
        var where = Lan.kind() === 'bt' ? 'Bluetooth'
          : Lan.kind() === 'udp' ? 'Wi-Fi ' + (Lan.udpInfo().ips[0] || '') + ':' + Lan.udpInfo().port
          : 'Room ' + Lan.code();
        n.textContent = where + ' \u00b7 ' + Lan.peerCount() + ' joined';
      } else n.textContent = state() === 3 ? 'Online games keep running.' : 'Paused.';
    };

    // THE SCREENSAVER: a local game with player 1 watching (SPECTATOR_MODE_1)
    // and two bots in rounds that never reach a limit. It runs until the player
    // opens the menu (Esc, or Start on a pad) and picks Leave; then the settings
    // go back. Other keys are kept from the game, so nothing makes player 1 join.
    var startSaver = function () {
      if (!atMenus() || saver) return;
      leaveBackdrop();
      endSplit();
      saver = true;
      config(SCREENSAVER);
      play('saver', 1);
      status('');
      show('none');
      root.classList.add('h5-saver');
    };

    // THE TITLE SCREEN'S BACKGROUND (BACKDROP above). It starts by itself at the
    // menus (Settings > Title screen) and ends when anything else starts: the next
    // start leaves it (aa_web_shell_play) after its lines are undone here, so the
    // lines a caller queues after a start still come last.
    var backdrop = false, backdropTurn = 0;
    var backdropWanted = function () { return params.get('titlebg') !== '0' && get('titlebg', 'live') === 'live'; };
    var backdropArena = function () {
      var a = arenaBuild(Math.random() < 0.5 ? 'random' : ARENA_IDS[1 + Math.floor(Math.random() * (ARENA_IDS.length - 1))]);
      return a ? arenaLines(a, Math.random() < 0.5 ? 'medium' : 'large') : [];
    };
    var startBackdrop = function () {
      backdrop = true;
      backdropTurn = Date.now();
      config(BACKDROP);
      config(backdropArena());
      play('bg', 1);
    };
    var leaveBackdrop = function (andLeave) {
      if (!backdrop) return;
      backdrop = false;
      config(settingLines());
      config(BACKDROP_UNDO);
      if (andLeave && state() >= 2) call('aa_web_shell_leave', [], []);
    };
    var endSaver = function () {
      if (!saver) return;
      saver = false;
      root.classList.remove('h5-saver');
      if (state() >= 2) call('aa_web_shell_leave', [], []);
      config(settingLines());
      show('main');
    };
    var idleSince = Date.now();
    var lanCountAt = 0;
    ['keydown', 'pointerdown', 'wheel', 'touchstart'].forEach(function (t) {
      window.addEventListener(t, function () { idleSince = Date.now(); }, { capture: true, passive: true });
    });
    ['keydown', 'keyup', 'keypress'].forEach(function (t) {
      window.addEventListener(t, function (e) {
        // camera keys work in the screensaver; only the keys that could make
        // player 1 join (chat, the spectator toggle, the console) are kept out
        if (saver && screen === 'none' && SAVER_BLOCKED.test(e.key)) { e.stopImmediatePropagation(); e.preventDefault(); }
      }, true);
    });

    root.addEventListener('change', function (e) {
      // Settings > Touch applies at once: saved, then the page is told (shell.html,
      // "SETTINGS > TOUCH, LIVE").
      if (e.target && e.target.dataset && e.target.dataset.touch) {
        put(e.target.dataset.touch, e.target.value);
        try { window.dispatchEvent(new Event('aa-touchprefs')); } catch (err) { /* very old browser */ }
      }
      if (e.target && (e.target.id === 'h5sp-n' || e.target.id === 'h5sp-mode')) splitShowRows();
      if (e.target && e.target.id === 'h5arena-map') arenaShow();
      if (e.target && e.target.id === 'h5host-access') $('h5host-passrow').hidden = e.target.value !== 'password';
      if (e.target && /^h5room-(mode|arena|size|bots|time|score|access)$/.test(e.target.id)) sendRoomSettings();
      if (e.target && (e.target.id === 'h5scores-period' || e.target.id === 'h5scores-mode')) loadScores();
    });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var act = b.dataset.act;
      if (act === 'deathmatch' || act === 'classic') showArena(act);
      else if (act === 'online') showOnline();
      else if (act === 'on-host') showHost();
      else if (act === 'on-find') showFind();
      else if (act === 'on-code') joinCode($('h5on-code').value);
      else if (act === 'on-joincode') { onStatus('h5joincodestatus', ''); show('joincode'); }
      else if (act === 'joincode-back') show('online');
      else if (act === 'pass-join') { var pc = passFor; if (pc) enterRoom(pc, $('h5pass').value); }
      else if (act === 'pass-back') show(passBack || 'online');
      else if (act === 'on-scores') showScores();
      else if (act === 'on-back') show('main');
      else if (act === 'host-create') createRoom();
      else if (act === 'host-back') show('online');
      else if (act === 'find-refresh') refreshFind();
      else if (act === 'find-code') joinCode($('h5find-code').value);
      else if (act === 'find-join') joinCode(b.dataset.code, b.dataset.access);
      else if (act === 'find-back') show('online');
      else if (act === 'room-start') { if (on.room) on.room.send('start'); }
      else if (act === 'room-ready') { if (on.room) { var meR = on.room.view.members.filter(function (m) { return m.id === on.room.you; })[0]; on.room.send('ready', { ready: !(meR && meR.ready) }); } }
      else if (act === 'room-join') { if (on.room) on.room.send('joingame'); }
      else if (act === 'room-leave') leaveRoom();
      else if (act === 'room-copy') copyLink();
      else if (act === 'scores-back') show('main');
      else if (act === 'arena-start') startArena();
      else if (act === 'arena-reroll') arenaShow(true);
      else if (act === 'arena-back') { saveArena(); show('main'); }
      else if (act === 'vios') join(VIOS);
      else if (act === 'saver') startSaver();
      else if (act === 'settings') { fillSettings(); show('settings'); }
      else if (act === 'split') { fillSplit(); show('split'); }
      else if (act === 'local') showLocal();
      else if (act === 'local-back') { saveLan(); show('online'); }
      else if (act === 'lan-host') hostLan('wifi');
      else if (act === 'bt-host') hostLan('bt');
      else if (act === 'lan-join') joinLan(b.dataset.ip ? Lan.joinUdp(b.dataset.ip, b.dataset.port) : Lan.joinWifi(params.get('bridge'), b.dataset.code));
      else if (act === 'lan-code') {
        var rc = $('h5lan-code').value.trim().toUpperCase();
        if (direct()) {
          var m = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/.exec(rc);
          if (!m) lanStatus('Enter an address like 192.168.1.20.', true);
          else joinLan(Lan.joinUdp(m[1], m[2] || 4534));
        } else if (!/^[A-Z]{4}$/.test(rc)) lanStatus('Room codes are 4 letters.', true);
        else joinLan(Lan.joinWifi(params.get('bridge'), rc));
      }
      else if (act === 'bt-find') findBt();
      else if (act === 'bt-join') joinLan(Lan.btJoin(b.dataset.address));
      else if (act === 'split-start') startSplit();
      else if (act === 'split-back') { readSplit(); show('online'); }
      else if (act === 'save') saveSettings();
      else if (act === 'back') show(inGame() ? 'pause' : 'main');
      else if (act === 'resume') show('none');
      else if (act === 'leave') { if (saver) endSaver(); else leave(); }
      else if (act === 'cancel-join') { call('aa_web_shell_leave', [], []); if (Lan && Lan.active()) Lan.stop(); pendingKind = null; joinGaveUp = Date.now(); show('main'); }
      else if (act === 'engine') { leaveBackdrop(true); config(['WEB_SHELL 0']); show('engine'); }
    });
    $('h5engine').addEventListener('click', function () { config(['WEB_SHELL 1']); show(inGame() ? 'none' : 'main'); });


    // ---- ONLINE: rooms on the game server (web/page/online.js, server/) ----------------------
    // As ShareDoom's: HOST A GAME makes a room, FIND GAME lists them (one cycle icon per place,
    // in the rider's colour), a room is players, chat and the game, and the host's own game hosts
    // the match while the room relays the datagrams (web/page/lan.js, the 'room' link).
    var Online = typeof AAOnline !== 'undefined' ? AAOnline : null;
    var on = { room: null, inGame: false, rosterTimer: null, scored: false, token: null, lines: [] };
    var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    // (what the server sends goes into the page's HTML as text, numbers or "#rrggbb" only, even
    // though the server cleans it: a fault there must not become markup or style here)
    var num = function (v) { var n = Math.round(Number(v) * 100) / 100; return isFinite(n) ? n : 0; };
    var hexOr = function (c, dflt) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c : dflt; };
    var hexColor = function (rgb) { return '#' + rgb.map(function (v) { return ('0' + Math.round(v * 17).toString(16)).slice(-2); }).join(''); };
    var myColor = function () { return hexColor((COLORS[+get('color', 0)] || COLORS[0])[1]); };
    var myName = function () { return cleanName(get('name', '')) || 'Player'; };
    // a light cycle seen from the side, in the rider's colour (an open place: an outline)
    var cycleIcon = function (color, cls) {
      var c = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '';
      var fill = c || 'none', stroke = c || '#4d6273';
      return '<svg class="h5-cyc' + (cls ? ' ' + cls : '') + '" viewBox="0 0 52 28" aria-hidden="true">' +
        '<path d="M6 17 C9 9 18 7 27 8 L40 9 C46 10 49 13 49 17 L43 19 L13 19 Z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.6" stroke-linejoin="round"/>' +
        '<circle cx="12" cy="20" r="6" fill="#06101a" stroke="' + stroke + '" stroke-width="2"/>' +
        '<circle cx="42" cy="20" r="6" fill="#06101a" stroke="' + stroke + '" stroke-width="2"/></svg>';
    };
    var slotIcons = function (slots) {
      var out = [], list = slots || [];
      list.slice(0, 16).forEach(function (s) {
        if (s.k === 'e') out.push(cycleIcon('', 'h5-empty'));
        else out.push(cycleIcon(s.t || s.c || (s.k === 'b' ? '#9aa7b3' : '#888888'), (s.k === 'b' ? 'h5-bot' : '') + (s.a === 0 ? ' h5-dead' : '')));
      });
      if (list.length > 16) out.push('<span class="h5-count">+' + (list.length - 16) + '</span>');
      return out.join('');
    };
    var MODE_NAMES = { deathmatch: 'Deathmatch', rounds: 'Rounds' };
    var sizeLabel = function (s) { return Arenas ? Arenas.SIZE_NAMES[s] || s : s; };
    var onStatus = function (id, text, warn) { var s = $(id); if (!s) return; s.textContent = text || ''; s.classList.toggle('h5-warn', !!warn); };

    // -- the menu, hosting, finding
    var showOnline = function () {
      if (!Online) return;
      onStatus('h5onstatus', '');
      show('online');
    };
    var showHost = function () {
      $('h5host-name').value = get('roomName', '') || (myName() + "'s game");
      $('h5host-access').value = get('roomAccess', 'public');
      $('h5host-passrow').hidden = $('h5host-access').value !== 'password';
      $('h5host-start').value = get('roomStart', 'ready');
      onStatus('h5hoststatus', '');
      show('host');
    };
    var roomGameDefaults = function () {
      var g;
      try { g = JSON.parse(get('roomGame', '{}')) || {}; } catch (e) { g = {}; }
      return { mode: g.mode || 'deathmatch', arena: g.arena || 'grid', size: g.size || 'medium',
               time: g.time !== undefined ? g.time : 5, score: g.score !== undefined ? g.score : 25 };
    };
    var createRoom = function () {
      var access = $('h5host-access').value, pass = $('h5host-pass').value;
      if (access === 'password' && !pass) { onStatus('h5hoststatus', 'Choose a password.', true); return; }
      put('roomName', $('h5host-name').value);
      put('roomAccess', access);
      onStatus('h5hoststatus', 'Making the room...');
      put('roomStart', $('h5host-start').value);
      Online.create({ name: $('h5host-name').value, access: access, password: pass, game: roomGameDefaults(), botQuota: +get('roomBots', 2),
                      readyUp: $('h5host-start').value !== 'host' })
        .then(function (code) { enterRoom(code, pass); })
        .catch(function (e) { onStatus('h5hoststatus', e.message === 'too many rooms' ? 'Too many rooms made from here. Try again in a few minutes.' : e.message, true); });
    };
    var showFind = function () {
      show('find');
      refreshFind();
    };
    var refreshFind = function () {
      onStatus('h5find-status', 'Looking for rooms...');
      Online.list($('h5find-q').value.trim()).then(function (rooms) {
        if (screen !== 'find') return;
        var box = $('h5find-list');
        box.innerHTML = '';
        onStatus('h5find-status', rooms.length ? '' : ($('h5find-q').value.trim() ? 'No rooms match.' : 'No public rooms right now. Host one!'));
        rooms.forEach(function (r) {
          var g = r.game || {};
          var card = document.createElement('button');
          card.className = 'h5-card' + (r.players >= r.maxPlayers ? ' h5-full' : '');
          card.dataset.act = 'find-join';
          card.dataset.code = r.code;
          card.dataset.access = r.access;
          var tags = [];
          if (r.inGame) tags.push('<span class="h5-tag h5-warm">IN GAME</span>');
          if (r.bots) tags.push('<span class="h5-tag">' + num(r.bots) + ' BOT' + (r.bots === 1 ? '' : 'S') + '</span>');
          if (r.access === 'password') tags.push('<span class="h5-tag">PASSWORD</span>');
          card.innerHTML = '<span class="h5-l1">' + esc(r.name) + '</span>' +
            '<span class="h5-l2">' + esc((MODE_NAMES[g.mode] || 'Deathmatch') + ' \u00b7 ' + (g.arenaName || 'Open grid') + ' (' + sizeLabel(g.size || 'medium') + ')') + '</span>' +
            '<span class="h5-l3">Host ' + esc(r.hostName) + (g.time ? ' \u00b7 ' + num(g.time) + ' min' : '') + (g.score ? ' \u00b7 ' + num(g.score) + (g.mode === 'rounds' ? ' points' : ' kills') : '') + '</span>' +
            '<span class="h5-side"><span class="h5-cycles">' + slotIcons(r.slots) + '</span>' +
            '<span class="h5-count">' + num(r.players) + '/' + num(r.maxPlayers) + ' \u00b7 ' + num(r.ping) + ' ms' + (r.country ? ' \u00b7 ' + esc(r.country) : '') + '</span>' +
            '<span class="h5-tags">' + tags.join('') + '</span></span>';
          box.appendChild(card);
        });
      }).catch(function (e) { if (screen === 'find') onStatus('h5find-status', e.message, true); });
    };
    var joinCode = function (raw, access) {
      var code = Online.cleanCode(raw);
      if (!code) {
        onStatus(screen === 'find' ? 'h5find-status' : screen === 'joincode' ? 'h5joincodestatus' : 'h5onstatus', 'Room codes are 6 letters and digits.', true);
        return;
      }
      if (access === 'password') { askPassword(code, ''); return; }
      enterRoom(code, '');
    };
    // a room with a password: its own screen, as ShareDoom's (passBack: where BACK goes)
    var passFor = null, passBack = null;
    var askPassword = function (code, why) {
      passFor = code;
      passBack = screen === 'find' ? 'find' : screen === 'joincode' ? 'joincode' : 'online';
      $('h5pass-room').textContent = 'Room ' + code;
      $('h5pass').value = '';
      onStatus('h5passstatus', why || '', !!why);
      show('password');
    };

    // -- a room
    var chatLine = function (html) {
      var box = $('h5room-chat');
      var p = document.createElement('div');
      p.innerHTML = html;
      box.appendChild(p);
      while (box.children.length > 120) box.removeChild(box.firstChild);
      box.scrollTop = box.scrollHeight;
    };
    var fillRoomChoices = function () {
      var a = $('h5room-arena');
      if (a.options.length) return;
      ARENA_IDS.forEach(function (id) { a.add(new Option(id === 'random' ? 'Random preset' : arenaName(id), id)); });
      ARENA_SIZES.forEach(function (s) { $('h5room-size').add(new Option(sizeLabel(s), s)); });
      [0, 1, 2, 3, 4, 6, 8].forEach(function (n) { $('h5room-bots').add(new Option(String(n), n)); });
      [3, 5, 10, 20, 30, 0].forEach(function (n) { $('h5room-time').add(new Option(n ? n + ' min' : 'None', n)); });
      [5, 10, 25, 50, 100, 0].forEach(function (n) { $('h5room-score').add(new Option(n ? String(n) : 'None', n)); });
    };
    // The address bar shows the room's link (?room=CODE) while this page is in a room, so the
    // address itself can be shared; gone again when it leaves. Not in the apps (no address bar).
    var showAddress = function (code) {
      try {
        if (!/^https?:$/.test(location.protocol) ||
            (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) return;
        var q = new URLSearchParams(location.search);
        q.delete('join');
        if (code) q.set('room', code); else q.delete('room');
        var qs = q.toString();
        var want = location.pathname + (qs ? '?' + qs : '') + location.hash;
        if (want !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', want);
      } catch (e) { /* an old browser: the address just stays */ }
    };
    var meIn = function (room) { return room && room.view ? (room.view.members || []).filter(function (m) { return m.id === room.you; })[0] : null; };
    var enterRoom = function (code, password) {
      if (on.room) on.room.close();
      fillRoomChoices();
      $('h5room-chat').innerHTML = '';
      $('h5room-slots').innerHTML = '';
      $('h5room-name').textContent = 'JOINING...';
      $('h5room-code').textContent = code;
      onStatus('h5roomstatus', '');
      show('room');
      var room = Online.connect(code, { name: myName(), color: myColor(), password: password });
      on.room = room;
      room.on('welcome', function () { if (on.room === room) showAddress((room.view && room.view.code) || code); drawRoom(); chatLine('<span class="h5-note">You are in room ' + esc(code) + '.</span>'); })
        .on('room', function () { drawRoom(); followRoom(); })
        .on('chat', function (m) { chatLine('<b>' + esc(m.name) + ':</b> ' + esc(m.text)); })
        .on('notice', function (m) { chatLine('<span class="h5-note">' + esc(m.text) + '</span>'); })
        .on('host', function (m) { if (m.member === room.you) chatLine('<span class="h5-note">You are the host now.</span>'); })
        .on('start', function (m) { startRoomGame(m); })
        .on('packet', function (peer, bytes) { if (Lan) Lan.roomPacket(peer, bytes); })
        .on('results', function (m) { roomResults(m); })
        .on('error', function (m) {
          var words = { password: 'Wrong password.', full: 'That room is full.', rate: 'Too many wrong passwords. Wait a minute.', 'not ready': 'Not everyone is ready yet.' };
          onStatus('h5roomstatus', words[m.reason] || ('The room said: ' + m.reason), true);
        })
        .on('closed', function (num) {
          if (on.room !== room) return;
          on.room = null;
          showAddress(null);
          stopRoster();
          if (on.inGame) { on.inGame = false; call('aa_web_shell_leave', [], []); }
          if (num === 4001) { show('online'); askPassword(code, password ? 'Wrong password.' : ''); return; }
          var why = { 4002: 'That room is full.', 4003: 'You were asked to leave that room.', 4007: 'Too many wrong passwords. Wait a minute.', 4008: 'The room is busy. Try again.' }[num];
          if (screen === 'room' || screen === 'none' || screen === 'connecting') { show('online'); onStatus('h5onstatus', why || 'You left the room.', !!why); }
        });
    };
    var drawRoom = function () {
      var room = on.room;
      if (!room || !room.view) return;
      var v = room.view, host = room.host(), me = meIn(room);
      $('h5room-name').textContent = v.name;
      $('h5room-code').textContent = v.code;
      var byName = {};
      (v.members || []).forEach(function (m) { byName[m.name] = m; });
      $('h5room-slots').innerHTML = (v.slots || []).map(function (s) {
        var col = hexOr(s.t || s.c, s.k === 'b' ? '#9aa7b3' : '#4d6273');
        var m = s.k === 'h' ? byName[s.n] : null;
        var tags = [];
        if (m && m.host) tags.push('<span class="h5-tag h5-warm">HOST</span>');
        if (m && !m.host && !v.inGame) tags.push('<span class="h5-tag">' + (m.ready ? 'READY' : 'NOT READY') + '</span>');
        if (m && m.id === room.you) tags.push('<span class="h5-tag">YOU</span>');
        if (m && m.rtt) tags.push('<span class="h5-tag">' + num(m.rtt) + ' ms</span>');
        if (s.k === 'b') tags.push('<span class="h5-tag">BOT</span>');
        var open = s.k === 'e';
        return '<div class="h5-slot' + (open ? ' h5-open' : '') + '" style="--pc:' + (open ? '#2b3a46' : col) + ';--pd:' + (open ? 'transparent' : col + '30') + '">' +
          cycleIcon(open ? '' : col, (s.k === 'b' ? 'h5-bot' : '') + (s.a === 0 ? ' h5-dead' : '')) +
          '<span class="h5-sname">' + (open ? 'Open' : esc(s.n)) + '</span>' + tags.join('') + '</div>';
      }).join('');
      var g = v.game || {};
      $('h5room-mode').value = g.mode || 'deathmatch';
      $('h5room-arena').value = g.arena || 'grid';
      $('h5room-size').value = g.size || 'medium';
      $('h5room-bots').value = String(v.botQuota);
      $('h5room-time').value = String(g.time);
      $('h5room-score').value = String(g.score);
      $('h5room-access').value = v.access;
      $('h5room-scorelabel').firstChild.nodeValue = g.mode === 'rounds' ? 'Points to win ' : 'Kills to win ';
      var aid = g.arena || 'grid';
      if (drawRoom.arena !== aid + '|' + (g.size || '')) {
        drawRoom.arena = aid + '|' + (g.size || '');
        var pa = aid !== 'random' && Arenas ? arenaBuild(aid) : null;
        $('h5room-preview').innerHTML = pa ? Arenas.preview(pa) : '';
        $('h5room-preview').style.display = pa ? '' : 'none';
        $('h5room-arenanote').textContent = (aid === 'random' ? 'A preset picked when the game starts' : arenaName(aid)) + ' \u00b7 ' + sizeLabel(g.size || 'medium');
      }
      ['mode', 'arena', 'size', 'bots', 'time', 'score', 'access'].forEach(function (k) { $('h5room-' + k).disabled = !host || v.inGame; });
      root.querySelector('[data-act="room-start"]').hidden = !host || v.inGame;
      var rb = root.querySelector('[data-act="room-ready"]');
      rb.hidden = host || v.inGame;
      rb.textContent = me && me.ready ? 'NOT READY' : 'READY';
      root.querySelector('[data-act="room-join"]').hidden = !(v.inGame && me && !me.playing && !host);
    };
    var sendRoomSettings = function () {
      var room = on.room;
      if (!room || !room.host() || !room.view) return;
      var game = { mode: $('h5room-mode').value, arena: $('h5room-arena').value, size: $('h5room-size').value,
                   time: +$('h5room-time').value, score: +$('h5room-score').value };
      put('roomGame', JSON.stringify(game));
      put('roomBots', $('h5room-bots').value);
      room.send('settings', { game: game, botQuota: +$('h5room-bots').value });
      var acc = $('h5room-access').value;
      if (acc !== room.view.access) {
        if (acc === 'password') {
          var pw = window.prompt('A password for the room') || '';
          if (pw) room.send('access', { access: 'password', password: pw });
          else $('h5room-access').value = room.view.access;
        } else room.send('access', { access: acc });
      }
    };
    var copyLink = function () {
      if (!on.room) return;
      var u = location.origin + location.pathname + '?room=' + on.room.code;
      var done = function () { onStatus('h5roomstatus', 'Link copied: ' + u); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u).then(done, function () { onStatus('h5roomstatus', u); });
      else onStatus('h5roomstatus', u);
    };
    var leaveRoom = function () {
      var room = on.room;
      on.room = null;
      showAddress(null);
      stopRoster();
      if (room) room.close();
      if (on.inGame) { on.inGame = false; call('aa_web_shell_leave', [], []); }
      show('online');
    };
    // the room's game ended for this page (the host ended it, or left): out of the game
    var followRoom = function () {
      var room = on.room;
      if (!room || !room.view || !on.inGame) return;
      var me = meIn(room);
      if (!room.view.inGame || (me && !me.playing && !room.host())) {
        on.inGame = false;
        stopRoster();
        if (state() >= 2) call('aa_web_shell_leave', [], []);
      }
    };

    // -- a room's game
    var startRoomGame = function (m) {
      var room = on.room;
      if (!room || !Lan) return;
      if (!atMenus() && !on.inGame) { onStatus('h5roomstatus', 'Leave the game you are in first.', true); return; }
      if (saver) endSaver();
      leaveBackdrop();
      endSplit();
      var g = m.game || {}, host = room.host();
      on.inGame = true;
      on.scored = false;
      on.token = null;
      on.lines = [];
      on.started = Date.now();
      on.mode = g.mode === 'rounds' ? 'rounds' : 'deathmatch';
      on.arena = g.arena || 'grid';
      ladder.tally = Online.tally();
      ladder.me = null;
      config(settingLines());
      config(['PLAYER_1 ' + myName()]);   // (the name the room knows, so results find this player)
      // every page has the presets' files: the host's choice is one of them
      if (Arenas) Arenas.PRESETS.forEach(function (a) { arenaReady(arenaBuild(a.id)); });
      if (host) {
        var id = g.arena === 'random' || !g.arena ? ARENA_IDS[1 + Math.floor(Math.random() * (ARENA_IDS.length - 1))] : g.arena;
        on.arena = id;
        Lan.hostRoom(function (peer, bytes) { room.packet(peer, bytes); });
        config(lanMatchLines(g.mode, 0, room.view && room.view.name));
        config(['NUM_AIS ' + Math.max(0, Math.min(8, +m.botQuota || 0)), 'LIMIT_TIME ' + (g.time || 100000), 'LIMIT_SCORE ' + (g.score || 100000)]);
        var a = arenaBuild(id);
        if (a) config(arenaLines(a, g.size || 'medium', true));
        play('real', 3);
        startRoster();
        console.log('[ONLINE] hosting room ' + room.code + ': ' + g.mode + ' on ' + id + ', ' + (m.botQuota || 0) + ' bots');
      } else {
        Lan.joinRoom(function (peer, bytes) { room.packet(peer, bytes); });
        // (the host's game needs a moment to be listening)
        setTimeout(function () {
          if (on.inGame && on.room === room) { play('real', 2, Lan.HOST); console.log('[ONLINE] joining room ' + room.code); }
        }, m.dropin ? 200 : 1500);
      }
      Online.scoreStart(on.mode).then(function (t) { on.token = t; }, function () { on.token = null; });
      // the room's first match: the coin tune (Film look), once the game is drawing
      if (!room.coinPlayed) {
        room.coinPlayed = true;
        setTimeout(function () { if (on.inGame && state() >= 2) call('aa_web_cue', ['number'], [2]); }, host ? 1500 : 3500);
      }
      status('');
      showStart();
    };
    var roster = function () {
      try { return JSON.parse(Module.ccall('aa_web_lobby_players', 'string', [], []) || '[]'); } catch (e) { return []; }
    };
    var startRoster = function () {
      stopRoster();
      on.rosterTimer = setInterval(function () {
        if (!on.room || !on.inGame || state() < 2) return;
        on.room.send('roster', { players: roster().map(function (p) { return { n: p.n, c: p.c, t: p.t, tn: p.tn, ai: p.ai, a: p.a, s: p.s }; }) });
      }, 2000);
    };
    var stopRoster = function () { clearInterval(on.rosterTimer); on.rosterTimer = null; };

    // -- results and the score board
    // Every game reads the ladder log (CONSOLE_LADDER_LOG, settingLines): the page whose game
    // hosts the match sees every kill. Offline it records its own player; in a room the host
    // counts everyone and sends the results, and each page records its own player.
    var ladder = { tally: null, me: null };
    var scoreLocal = null;     // an offline match: {mode, arena, bots, token, started}
    var origLog = console.log;
    console.log = function (s) {
      if (typeof s === 'string' && s.lastIndexOf('[L] ', 0) === 0 && ladder.tally) {
        if (!ladder.me) { var mine = roster().filter(function (p) { return p.me; })[0]; if (mine) ladder.me = mine.l; }
        ladder.tally.line(s, ladder.me);
        if (on.inGame) { on.lines.push(s); if (on.lines.length > 5000) on.lines.shift(); }
        if (/^\[L\] MATCH_WINNER /.test(s)) setTimeout(matchOver, 0);
      }
      return origLog.apply(console, arguments);
    };
    var startScoring = function (mode, arena, bots) {
      ladder.tally = Online ? Online.tally() : null;
      ladder.me = null;
      scoreLocal = Online ? { mode: mode === 'classic' ? 'rounds' : 'deathmatch', arena: arena, bots: bots, token: null, started: Date.now() } : null;
      if (scoreLocal) {
        var mine = scoreLocal;
        Online.scoreStart(mine.mode).then(function (t) { mine.token = t; }, function () {});
      }
    };
    // everyone's kills and deaths from the host's lines, by ladder name
    var countAll = function (lines) {
      var c = {};
      var who = function (n) { return (c[n] = c[n] || { kills: 0, deaths: 0 }); };
      lines.forEach(function (s) {
        var m = /^\[L\] (\S+) (.*)$/.exec(s);
        if (!m) return;
        var a = m[2].split(' ');
        if (m[1] === 'DEATH_FRAG') { who(a[1]).kills++; who(a[0]).deaths++; }
        else if (m[1] === 'DEATH_SUICIDE' || m[1] === 'DEATH_TEAMKILL') who(a[0]).deaths++;
      });
      return c;
    };
    var matchOver = function () {
      var t = ladder.tally, secs;
      if (!t) return;
      if (on.room && on.inGame && on.room.host()) {
        // the room's results: every human, by the names the room knows
        var counts = countAll(on.lines), rows = [];
        roster().filter(function (p) { return !p.ai; }).forEach(function (p) {
          var k = counts[p.l] || { kills: 0, deaths: 0 };
          rows.push({ name: p.n, kills: k.kills, deaths: k.deaths, win: (t.winners || []).indexOf(p.l) >= 0 });
        });
        on.room.send('results', { rows: rows, secs: Math.round((Date.now() - on.started) / 1000) });
      } else if (scoreLocal && !on.inGame && ladder.me) {
        var r = scoreLocal;
        scoreLocal = null;
        secs = Math.round((Date.now() - r.started) / 1000);
        submitScore(r.token, r.mode, r.arena, t.kills, t.deaths, (t.winners || []).indexOf(ladder.me) >= 0, secs, false, r.bots);
      }
    };
    var roomResults = function (m) {
      if (on.scored) return;
      var mine = (m.rows || []).filter(function (r) { return r.name === myName(); })[0];
      if (!mine) return;
      on.scored = true;
      chatLine('<span class="h5-note">' + (mine.win ? 'You won' : 'Match over') + ': ' + num(mine.kills) + ' kills, ' + num(mine.deaths) + ' deaths.</span>');
      var bots = on.room && on.room.view ? on.room.view.botQuota : 0;
      submitScore(on.token, m.mode || on.mode, on.arena, mine.kills, mine.deaths, mine.win, Math.round((Date.now() - on.started) / 1000), true, bots);
    };
    var submitScore = function (token, mode, arena, kills, deaths, win, secs, online, bots) {
      if (!Online || !token || !cleanName(get('name', '')) || secs < 10) return;
      Online.scoreSubmit({ token: token, name: myName(), mode: mode, arena: ARENA_IDS.indexOf(arena) >= 0 ? arena : 'grid',
                           kills: kills, deaths: deaths, win: !!win, secs: secs, online: !!online, bots: Math.min(16, +bots || 0) })
        .then(function () { console.log('[SCORES] recorded: ' + (win ? 'win' : 'loss') + ', ' + kills + '/' + deaths); },
              function (e) { console.log('[SCORES] not recorded: ' + e.message); });
    };
    var showScores = function () {
      $('h5scores-period').value = get('scoresPeriod', 'week');
      show('scores');
      loadScores();
    };
    var loadScores = function () {
      put('scoresPeriod', $('h5scores-period').value);
      onStatus('h5scores-status', 'Loading...');
      Online.scores($('h5scores-period').value, $('h5scores-mode').value).then(function (j) {
        var rows = j.rows || [];
        onStatus('h5scores-status', rows.length ? '' : 'No matches yet. Set a name in Settings and finish a match.');
        $('h5scores-rows').innerHTML = rows.map(function (r, i) {
          return '<tr><td>' + (i + 1) + '</td><td>' + esc(r.name) + '</td><td>' + num(r.wins) + '</td><td>' + num(r.losses) + '</td><td>' + num(r.kills) + '</td><td>' + num(r.deaths) + '</td><td>' + num(r.kdr).toFixed(2) + '</td></tr>';
        }).join('');
      }).catch(function (e) { onStatus('h5scores-status', e.message, true); });
    };
    // ?room=CODE: straight into that room once the game is ready
    // (?join=CODE too, ShareDoom's form). Gone from the address until the room lets us in:
    // showAddress puts it back then, and a refused join leaves a clean address.
    var linkRoom = Online && Online.cleanCode(params.get('room') || params.get('join'));
    if (linkRoom) showAddress(null);

    // ---- the keyboard ------------------------------------------------------------
    var focusables = function () {
      var s = root.querySelector('.h5-screen[data-name="' + screen + '"]');
      return s ? Array.prototype.slice.call(s.querySelectorAll('button, input, select')) : [];
    };
    var onKey = function (e) {
      if (screen === 'engine') return;                  // the game's own menus have the keys
      if (screen === 'none') {                           // in a game: only Escape is ours
        var menuOpen = Module['_aa_web_shell_menu_open'];
        var free = inGame() && !(menuOpen && menuOpen());
        if (e.key === 'Escape' && free) {
          if (e.type === 'keydown') show('pause');
          e.stopImmediatePropagation(); e.preventDefault();
        } else if ((e.key === 'm' || e.key === 'M') && free && !e.ctrlKey && !e.altKey && !e.metaKey) {
          if (e.type === 'keydown' && !e.repeat) {
            // (not "on": a var here would shadow the online state, on, in all of onKey)
            var mapOn = get('map', 'off') === 'off';
            if (!mapOn) put('mapLast', get('map', 'tr'));
            put('map', mapOn ? get('mapLast', 'tr') : 'off');
            config(mapLines());
            call('aa_web_save_config', [], []);
          }
          e.stopImmediatePropagation(); e.preventDefault();
        }
        return;
      }
      // the layer is open: no key reaches the game
      e.stopImmediatePropagation();
      if (e.type !== 'keydown') return;
      var t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT');
      if (e.key === 'Escape') {
        e.preventDefault();
        if (screen === 'settings') show(inGame() ? 'pause' : 'main');
        else if (screen === 'split') { readSplit(); show('online'); }
        else if (screen === 'local') { saveLan(); show('online'); }
        else if (screen === 'arena') { saveArena(); show('main'); }
        else if (screen === 'online') show('main');
        else if (screen === 'host' || screen === 'find' || screen === 'joincode') show('online');
        else if (screen === 'password') show(passBack || 'online');
        else if (screen === 'scores') show('main');
        else if (screen === 'pause') show('none');
        return;
      }
      if (e.key === 'Enter' && t && t.id === 'h5room-say') {
        var said = t.value.trim();
        if (said && on.room) on.room.send('chat', { text: said });
        t.value = '';
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' && t && t.id === 'h5find-q') { refreshFind(); e.preventDefault(); return; }
      if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || (t.tagName === 'SELECT' && /Arrow/.test(e.key)))) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        var f = focusables(), i = f.indexOf(document.activeElement);
        if (f.length) f[(i + (e.key === 'ArrowDown' ? 1 : f.length - 1) + (i < 0 ? 1 : 0)) % f.length].focus();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('keypress', function (e) { if (screen !== 'none' && screen !== 'engine') e.stopImmediatePropagation(); }, true);

    // ---- following the game ------------------------------------------------------
    var tick = function () {
      var s = state();
      if (s < 0) return;
      seatsUpdate(s);
      if (s >= 1 && !applied) { applied = true; config(settingLines()); }
      root.classList.toggle('h5-ready', s >= 1);
      root.classList.toggle('h5-public-relay', onPublicRelay());
      var g = games();
      if (g !== lastGames) {                               // a start happened: the kind asked for
        if (lastGames >= 0 || pendingKind) running = pendingKind || 'real';
        lastGames = g;
        pendingKind = null;
        freshStart = true;
        if (starting) { starting = false; if (screen === 'connecting') show('none'); }
      }
      if (s >= 2 && freshStart && s === lastState) freshStart = false;
      if (s !== lastState) {
        var was = lastState;
        lastState = s;
        if (s >= 2) freshStart = false;
        if (s >= 2 && running !== 'bg' && (screen === 'connecting' || screen === 'main')) show('none');   // the game took over
        if (s === 1 && was >= 2 && !pendingKind && !freshStart) {          // a game ended (not one left for the next start)
          var kind = running;
          running = null;
          if (kind === 'saver' && saver) { config(SCREENSAVER); play('saver', 1); return; }   // ran out: another
          if (kind === 'bg') { if (backdrop) play('bg', 1); return; }
          endSplit();
          if (Lan && Lan.active()) Lan.stop();
          scoreLocal = null;
          ladder.tally = null;
          if (on.room) {                                   // a room's game: back to the room
            var wasIn = on.inGame;
            on.inGame = false;
            stopRoster();
            if (wasIn && on.room.host()) on.room.send('ended');
            else if (wasIn && on.room.view && on.room.view.inGame) on.room.send('leavegame');
            show('room');
            drawRoom();
            return;
          }
          if (screen !== 'engine') { show('main'); status(''); }
        }
      }
      if (linkRoom && applied && s >= 1) { var lr = linkRoom; linkRoom = null; showOnline(); enterRoom(lr, ''); }
      // the title screen's match: at the menus, nothing else started or starting
      if (backdropWanted() && !backdrop && !saver && s === 1 && !pendingKind && applied && BACKDROP_SCREENS[screen] &&
          Date.now() - joinGaveUp > 4000 &&
          !(Lan && Lan.active())) startBackdrop();
      if (backdrop && running === 'bg' && !pendingKind && Date.now() - backdropTurn > BACKDROP_TURN) {
        backdropTurn = Date.now();
        config(backdropArena());                          // from the next round
      }
      var idle = IDLE[get('idle', 'off')] || 0;
      if (idle && !saver && atMenus() && screen === 'main' && Date.now() - idleSince > idle * 60000) startSaver();
      if (Lan && Lan.mode() === 'host' && Lan.kind() !== 'bt' && s >= 2 && Date.now() - (lanCountAt || 0) > 3000) {
        lanCountAt = Date.now();
        var pc = Module['_aa_web_player_count'];
        if (pc) Lan.players(pc());
      }
      if (screen === 'connecting' && s === 1 && Date.now() - joinStarted > 25000) {
        // give up as CANCEL does: the engine drops the attempt. Only switching
        // the menu left it connecting, and the backdrop then started on top of
        // it as a plain skirmish (seen after tabbing back to a hung join).
        call('aa_web_shell_leave', [], []);
        joinGaveUp = Date.now();
        if (Lan && Lan.active()) Lan.stop();
        running = null;
        pendingKind = null;
        status("Couldn't join.", true);
        show('main');
      }
    };
    setInterval(tick, 150);

    // the middle button and the wheel are the game's: no autoscroll, no page scroll
    var canvas = document.getElementById('canvas');
    if (canvas) {
      canvas.addEventListener('mousedown', function (e) { if (e.button === 1) e.preventDefault(); });
      canvas.addEventListener('auxclick', function (e) { if (e.button === 1) e.preventDefault(); });
      canvas.addEventListener('wheel', function (e) { e.preventDefault(); }, { passive: false });
    }

    // ---- gamepads (web/page/gamepad.js) ----------------------------------------
    var moveFocus = function (dir) {
      var f = focusables(), i = f.indexOf(document.activeElement);
      if (f.length) f[(i + (dir > 0 ? 1 : f.length - 1) + (i < 0 ? 1 : 0)) % f.length].focus();
    };
    var stepSelect = function (dir) {
      var el = document.activeElement;
      if (!el || el.tagName !== 'SELECT') return;
      var i = el.selectedIndex + dir;
      if (i >= 0 && i < el.options.length) el.selectedIndex = i;
    };
    if (typeof AAGamepad !== 'undefined') {
      padsUp = !!AAGamepad.create(Module, {
        extra: function (p) { return seats.bits(p); },
        mode: function () {
          if (screen === 'engine') return 'off';
          if (screen === 'none') {
            var mo = Module['_aa_web_shell_menu_open'];
            return inGame() && !(mo && mo()) ? 'game' : 'off';
          }
          return 'menu';
        },
        menu: function (ev) {
          if (screen === 'none') { if (ev === 'start' && inGame()) show('pause'); return; }
          if (ev === 'up' || ev === 'down') moveFocus(ev === 'down' ? 1 : -1);
          else if (ev === 'left' || ev === 'right') stepSelect(ev === 'right' ? 1 : -1);
          else if (ev === 'accept') { var el = document.activeElement; if (el && el.click && el.tagName !== 'SELECT') el.click(); }
          else if (ev === 'back' || ev === 'start') {
            if (screen === 'settings') show(inGame() ? 'pause' : 'main');
            else if (screen === 'split') { readSplit(); show('online'); }
            else if (screen === 'local') { saveLan(); show('online'); }
            else if (screen === 'arena') { saveArena(); show('main'); }
            else if (screen === 'online') show('main');
            else if (screen === 'host' || screen === 'find' || screen === 'joincode') show('online');
        else if (screen === 'password') show(passBack || 'online');
        else if (screen === 'scores') show('main');
            else if (screen === 'pause') show('none');
          }
        },
        player: function (k) { return padMap[k]; },
        activity: function () { idleSince = Date.now(); },
        log: function (line) { console.log(line); },
      });
    }

    show('main');
    // state(): 1 while the title screen's match runs, as at the menus
    var shellState = function () { var s = state(); return s >= 2 && (running === 'bg' || (pendingKind === 'bg' && !saver)) ? 1 : s; };
    return { show: show, state: shellState, screensaver: function (on) { if (on) startSaver(); else endSaver(); },
             saverOn: function () { return saver; },
             // (for the gates: the online room this page is in, and its game)
             online: function () { return { room: on.room, inGame: on.inGame }; } };
  };

  return { enabled: enabled, create: create, cleanName: cleanName, validHost: validHost,
           PRESETS: PRESETS, HUD: HUD, WASD: WASD, keyLines: keyLines, SCREENSAVER: SCREENSAVER,
           splitConfig: splitConfig, splitProblems: splitProblems, splitLines: splitLines,
           splitMatchLines: splitMatchLines, splitPadMap: splitPadMap, COLORS: COLORS,
           lanMatchLines: lanMatchLines, BACKDROP: BACKDROP, matchConfig: matchConfig, matchLines: matchLines };
})();
