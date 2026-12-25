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
  var LAYOUT_NAMES = { wasd: 'WASD', arrows: 'Arrows', ijkl: 'IJKL', numpad: 'Numpad', none: 'None' };
  var SPLIT_KEYS = ['wasd', 'arrows', 'ijkl', 'numpad'];
  var SPLIT_CHOICES = { n: [2, 3, 4], mode: ['deathmatch', 'rounds'], bots: [0, 1, 2, 3, 4, 6, 8],
                        teams: ['ffa', 'coop'], time: [3, 5, 10, 20, 0], kills: [10, 25, 50, 0], rounds: [5, 10, 20] };
  var SPLIT_DEFAULT = { n: 2, mode: 'deathmatch', bots: 2, teams: 'ffa', time: 5, kills: 25, rounds: 10 };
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
      var keys = q.keys === 'none' || LAYOUTS[q.keys] ? q.keys : SPLIT_KEYS[i];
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
      if (q.keys !== 'none') {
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
  var splitLines = function (c) {
    var lines = ['VIEWPORT_CONF ' + VIEWPORTS[c.n]].concat(splitKeyLines(c));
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
                     'CYCLE_INVULNERABLE_TIME 0', 'SHOW_HUD 0'];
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
  // once. A page opened without one gets the saved (or default) relay by
  // reloading once with it, before anything else has loaded.
  if (enabled && !params.get('bridge') && !params.get('nobridge')) {
    var relay = get('relay', defaultRelay());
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

    var screen = 'main';      // main | settings | pause | connecting | engine
    var lastState = -1;
    var applied = false;
    var joinStarted = 0;

    var paused = false;
    var show = function (name) {
      screen = name;
      // an offline game stops while its menu (or settings from it) is open
      var wantPause = (name === 'pause' || name === 'settings') && state() === 2;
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
      if (first) first.focus();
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
        lines.push('VIEWPORT_CONF 0');
        lines = lines.concat(keyLines(1));
        lines.push('SPECTATOR_MODE_1 0');
      }
      // the mouse: middle button first/third person, the wheel camera distance
      var mk = Module['_aa_web_mouse_key'];
      if (mk && mk(2) > 0) {
        lines.push('KEYBOARD ' + mk(2) + ' PLAYER_BIND WEB_FIRST_PERSON 1',
                   'KEYBOARD ' + mk(4) + ' PLAYER_BIND WEB_CAMERA_CLOSER 1',
                   'KEYBOARD ' + mk(5) + ' PLAYER_BIND WEB_CAMERA_FARTHER 1');
      }
      lines = lines.concat(mapLines());
      lines.push('SPECTATOR_AUTO_CAMERA ' + (get('autocam', 'auto') === 'auto' ? 1 : 0),
                 'SPECTATOR_HIDE_TEXT ' + (get('spectext', 'hide') === 'hide' ? 1 : 0));
      return lines;
    };
    // ---- split screen ----------------------------------------------------------
    // Saved as h5.split (JSON). Player 1's name and colour are the ones in Settings.
    var splitOn = false;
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
    var fillChoice = function (id, key, label) {
      var sel = $(id);
      if (!sel.options.length) SPLIT_CHOICES[key].forEach(function (v) { sel.add(new Option(label(v), v)); });
    };
    var fillSplit = function () {
      var c = splitCfg();
      fillChoice('h5sp-n', 'n', String);
      fillChoice('h5sp-mode', 'mode', function (v) { return SPLIT_LABELS.mode[v]; });
      fillChoice('h5sp-bots', 'bots', String);
      fillChoice('h5sp-teams', 'teams', function (v) { return SPLIT_LABELS.teams[v]; });
      fillChoice('h5sp-time', 'time', function (v) { return v ? v + ' min' : 'None'; });
      fillChoice('h5sp-kills', 'kills', function (v) { return v ? String(v) : 'None'; });
      fillChoice('h5sp-rounds', 'rounds', String);
      ['n', 'mode', 'bots', 'teams', 'time', 'kills', 'rounds'].forEach(function (k) { $('h5sp-' + k).value = String(c[k]); });
      var rows = $('h5sp-rows');
      if (!rows.children.length) {
        for (var i = 1; i <= 4; i++) {
          var row = document.createElement('div');
          row.className = 'h5-sp-row';
          row.dataset.p = i;
          row.innerHTML = '<b>P' + i + '</b>' +
            '<input id="h5sp-name-' + i + '" type="text" maxlength="16" spellcheck="false" autocomplete="off" aria-label="Player ' + i + ' name">' +
            '<select id="h5sp-color-' + i + '" aria-label="Player ' + i + ' colour"></select>' +
            '<select id="h5sp-keys-' + i + '" aria-label="Player ' + i + ' keys"></select>' +
            '<select id="h5sp-pad-' + i + '" aria-label="Player ' + i + ' gamepad"></select>';
          rows.appendChild(row);
          var cs = $('h5sp-color-' + i), ks = $('h5sp-keys-' + i), ps = $('h5sp-pad-' + i);
          COLORS.forEach(function (col, j) { cs.add(new Option(col[0], j)); });
          SPLIT_KEYS.concat('none').forEach(function (k) { ks.add(new Option(LAYOUT_NAMES[k], k)); });
          [1, 2, 3, 4, 0].forEach(function (n) { ps.add(new Option(n ? 'Pad ' + n : 'None', n)); });
        }
      }
      for (var p = 1; p <= 4; p++) {
        var q = c.p[p - 1];
        $('h5sp-name-' + p).value = q.name;
        $('h5sp-color-' + p).value = String(q.color);
        $('h5sp-keys-' + p).value = q.keys;
        $('h5sp-pad-' + p).value = String(q.pad);
      }
      splitShowRows();
      $('h5spstatus').textContent = '';
    };
    var splitShowRows = function () {
      var n = +$('h5sp-n').value, dm = $('h5sp-mode').value === 'deathmatch';
      Array.prototype.forEach.call($('h5sp-rows').children, function (r) { r.hidden = +r.dataset.p > n; });
      $('h5sp-kills').closest('label').hidden = !dm;
      $('h5sp-rounds').closest('label').hidden = dm;
    };
    var readSplit = function () {
      var raw = {};
      ['n', 'mode', 'bots', 'teams', 'time', 'kills', 'rounds'].forEach(function (k) { raw[k] = $('h5sp-' + k).value; });
      raw.p = [1, 2, 3, 4].map(function (i) {
        return { name: $('h5sp-name-' + i).value, color: $('h5sp-color-' + i).value,
                 keys: $('h5sp-keys-' + i).value, pad: $('h5sp-pad-' + i).value };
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
      if (state() !== 1) return;
      if (saver) endSaver();
      splitOn = true;
      padMap = splitPadMap(c);
      config(settingLines());
      config(splitMatchLines(c));
      call('aa_web_save_config', [], []);
      call('aa_web_shell_play', ['number', 'string'], [1, '']);
      console.log('[SPLIT] ' + c.n + ' players, ' + c.mode + ', ' + c.bots + ' bots, pads ' + padMap.join(','));
      status('');
      show('none');
    };
    var endSplit = function () {
      if (!splitOn) return;
      splitOn = false;
      padMap = [0, 0, 0, 0];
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
      $('h5autocam').value = get('autocam', 'auto');
      $('h5spectext').value = get('spectext', 'hide');
      $('h5relay').value = get('relay', params.get('bridge') || defaultRelay());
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
      put('autocam', $('h5autocam').value);
      put('spectext', $('h5spectext').value);
      config(settingLines());
      film();
      call('aa_web_save_config', [], []);
      var r = $('h5relay').value.trim();
      if (changedLook || (r && validRelay(r) && r !== (params.get('bridge') || ''))) {
        if (r && validRelay(r)) {
          put('relay', r);
          params.set('bridge', r);
        }
        location.replace(location.pathname + '?' + params.toString());  // the relay needs a fresh start
        return;
      }
      show(lastState >= 2 ? 'pause' : 'main');
    };

    // ---- actions ---------------------------------------------------------------
    var saver = false;
    var playLocal = function (preset) {
      if (state() !== 1) return;
      if (saver) endSaver();
      endSplit();
      config(settingLines());
      config(PRESETS[preset] || PRESETS.deathmatch);
      call('aa_web_shell_play', ['number', 'string'], [1, '']);
      status('');
      show('none');
    };
    var join = function (target) {
      if (state() !== 1) return;
      if (saver) endSaver();
      endSplit();
      if (!params.get('bridge')) { status('No relay set (Settings).', true); return; }
      if (!validHost(target)) { status('Enter a host or host:port.', true); return; }
      if (target.indexOf(':') < 0) target += ':4534';
      if (onPublicRelay() && target.toLowerCase() !== VIOS) { status('The public relay only joins ' + VIOS + '.', true); return; }
      put('lastHost', target);
      call('aa_web_shell_play', ['number', 'string'], [2, target]);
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
    };
    var hostLan = function (how) {
      if (!Lan || state() !== 1) return;
      saveLan();
      if (saver) endSaver();
      endSplit();
      var name = lanName();
      lanStatus('Hosting...');
      var started = how === 'bt' ? Lan.btHost(name) : direct() ? Lan.hostUdp(name) : Lan.hostWifi(params.get('bridge'), name);
      started.then(function () {
        config(settingLines());
        config(lanMatchLines($('h5lan-mode').value, $('h5lan-bots').value, name));
        call('aa_web_shell_play', ['number', 'string'], [3, '']);
        console.log('[SHELL] hosting a local game over ' + (how === 'bt' ? 'Bluetooth' : Lan.kind() === 'udp' ? 'Wi-Fi (direct, port ' + Lan.udpInfo().port + ')' : 'Wi-Fi') + (Lan.code() ? ', room ' + Lan.code() : ''));
        lanStatus('');
        status('');
        show('none');
      }).catch(function (e) { lanStatus(e.message, true); });
    };
    var joinLan = function (linking) {
      if (!Lan || state() !== 1) return;
      if (saver) endSaver();
      endSplit();
      lanStatus('Connecting...');
      linking.then(function () {
        config(settingLines());
        call('aa_web_shell_play', ['number', 'string'], [2, Lan.HOST]);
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
      if (state() !== 1 || saver) return;
      endSplit();
      saver = true;
      config(SCREENSAVER);
      call('aa_web_shell_play', ['number', 'string'], [1, '']);
      status('');
      show('none');
      root.classList.add('h5-saver');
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
      if (e.target && (e.target.id === 'h5sp-n' || e.target.id === 'h5sp-mode')) splitShowRows();
    });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var act = b.dataset.act;
      if (act === 'deathmatch' || act === 'classic') playLocal(act);
      else if (act === 'vios') join(VIOS);
      else if (act === 'saver') startSaver();
      else if (act === 'join') join($('h5host').value.trim());
      else if (act === 'settings') { fillSettings(); show('settings'); }
      else if (act === 'split') { fillSplit(); show('split'); }
      else if (act === 'local') showLocal();
      else if (act === 'local-back') { saveLan(); show('main'); }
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
      else if (act === 'split-back') { readSplit(); show('main'); }
      else if (act === 'save') saveSettings();
      else if (act === 'back') show(lastState >= 2 ? 'pause' : 'main');
      else if (act === 'resume') show('none');
      else if (act === 'leave') { if (saver) endSaver(); else leave(); }
      else if (act === 'cancel-join') { call('aa_web_shell_leave', [], []); if (Lan && Lan.active()) Lan.stop(); show('main'); }
      else if (act === 'engine') { config(['WEB_SHELL 0']); show('engine'); }
    });
    $('h5engine').addEventListener('click', function () { config(['WEB_SHELL 1']); show(lastState >= 2 ? 'none' : 'main'); });
    $('h5host').value = get('lastHost', '');

    // ---- the keyboard ------------------------------------------------------------
    var focusables = function () {
      var s = root.querySelector('.h5-screen[data-name="' + screen + '"]');
      return s ? Array.prototype.slice.call(s.querySelectorAll('button, input, select')) : [];
    };
    var onKey = function (e) {
      if (screen === 'engine') return;                  // the game's own menus have the keys
      if (screen === 'none') {                           // in a game: only Escape is ours
        var menuOpen = Module['_aa_web_shell_menu_open'];
        var free = lastState >= 2 && !(menuOpen && menuOpen());
        if (e.key === 'Escape' && free) {
          if (e.type === 'keydown') show('pause');
          e.stopImmediatePropagation(); e.preventDefault();
        } else if ((e.key === 'm' || e.key === 'M') && free && !e.ctrlKey && !e.altKey && !e.metaKey) {
          if (e.type === 'keydown' && !e.repeat) {
            var on = get('map', 'off') === 'off';
            if (!on) put('mapLast', get('map', 'tr'));
            put('map', on ? get('mapLast', 'tr') : 'off');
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
        if (screen === 'settings') show(lastState >= 2 ? 'pause' : 'main');
        else if (screen === 'split') { readSplit(); show('main'); }
        else if (screen === 'local') { saveLan(); show('main'); }
        else if (screen === 'pause') show('none');
        return;
      }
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
      if (s >= 1 && !applied) { applied = true; config(settingLines()); }
      root.classList.toggle('h5-ready', s >= 1);
      root.classList.toggle('h5-public-relay', onPublicRelay());
      if (s !== lastState) {
        if (s >= 2 && (screen === 'connecting' || screen === 'main')) show('none');   // the game took over
        if (s === 1 && lastState >= 2 && saver) {          // a screensaver match ran out: another
          lastState = s;
          config(SCREENSAVER);
          call('aa_web_shell_play', ['number', 'string'], [1, '']);
          return;
        }
        if (s === 1 && lastState >= 2) { endSplit(); if (Lan && Lan.active()) Lan.stop(); }
        if (s === 1 && lastState >= 2 && screen !== 'engine') { show('main'); status(''); }  // the game ended
        lastState = s;
      }
      var idle = IDLE[get('idle', 'off')] || 0;
      if (idle && !saver && s === 1 && screen === 'main' && Date.now() - idleSince > idle * 60000) startSaver();
      if (Lan && Lan.mode() === 'host' && Lan.kind() !== 'bt' && s >= 2 && Date.now() - (lanCountAt || 0) > 3000) {
        lanCountAt = Date.now();
        var pc = Module['_aa_web_player_count'];
        if (pc) Lan.players(pc());
      }
      if (screen === 'connecting' && s === 1 && Date.now() - joinStarted > 25000) {
        if (Lan && Lan.active()) Lan.stop();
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
      AAGamepad.create(Module, {
        mode: function () {
          if (screen === 'engine') return 'off';
          if (screen === 'none') {
            var mo = Module['_aa_web_shell_menu_open'];
            return lastState >= 2 && !(mo && mo()) ? 'game' : 'off';
          }
          return 'menu';
        },
        menu: function (ev) {
          if (screen === 'none') { if (ev === 'start' && lastState >= 2) show('pause'); return; }
          if (ev === 'up' || ev === 'down') moveFocus(ev === 'down' ? 1 : -1);
          else if (ev === 'left' || ev === 'right') stepSelect(ev === 'right' ? 1 : -1);
          else if (ev === 'accept') { var el = document.activeElement; if (el && el.click && el.tagName !== 'SELECT') el.click(); }
          else if (ev === 'back' || ev === 'start') {
            if (screen === 'settings') show(lastState >= 2 ? 'pause' : 'main');
            else if (screen === 'split') { readSplit(); show('main'); }
            else if (screen === 'local') { saveLan(); show('main'); }
            else if (screen === 'pause') show('none');
          }
        },
        player: function (k) { return padMap[k]; },
        activity: function () { idleSince = Date.now(); },
        log: function (line) { console.log(line); },
      });
    }

    show('main');
    return { show: show, state: state, screensaver: function (on) { if (on) startSaver(); else endSaver(); },
             saverOn: function () { return saver; } };
  };

  return { enabled: enabled, create: create, cleanName: cleanName, validHost: validHost,
           PRESETS: PRESETS, HUD: HUD, WASD: WASD, keyLines: keyLines, SCREENSAVER: SCREENSAVER,
           splitConfig: splitConfig, splitProblems: splitProblems, splitLines: splitLines,
           splitMatchLines: splitMatchLines, splitPadMap: splitPadMap, COLORS: COLORS,
           lanMatchLines: lanMatchLines };
})();
