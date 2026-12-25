// web/page/online.js -- THE ONLINE GAME'S SERVER (server/, a Cloudflare Worker), as the page
// talks to it: the room list, making a room, a room's WebSocket, and the score board. The same
// shape as ShareDoom's src/online/net.js.
//
// A room's game: the host's own game hosts the match and the others' games join it; the room
// relays the datagrams (web/page/lan.js, the 'room' link). Binary messages on the room's socket
// are [peer][datagram]; JSON messages are the room's protocol (server/src/room.js).
//
// The server is SERVER below. ?server= picks another one only on a local test page (http on
// localhost): a link from a stranger can never send a player's name and games elsewhere.
//
// No line in this file may start with '#' (emcc's shell preprocessor).
var AAOnline = (function () {
  'use strict';

  var SERVER = 'https://tronserver.viosarcade.xyz';
  var loc = typeof location !== 'undefined' ? location : { protocol: 'https:', hostname: '', search: '' };
  var devPage = /^(localhost|127\.0\.0\.1)$/.test(loc.hostname) && loc.protocol === 'http:';
  var server = function () {
    if (devPage) {
      var p = new URLSearchParams(loc.search).get('server');
      if (p && /^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?$/.test(p)) return p;
    }
    return SERVER;
  };
  var wsBase = function () { return server().replace(/^http/, 'ws'); };

  // This browser's token: the room knows a member coming back after a drop by it.
  var store = (function () { try { return window.localStorage; } catch (e) { return null; } })();
  var token = function () {
    var t = store && store.getItem('h5.onlineToken');
    if (!t || t.length < 16) {
      var b = new Uint8Array(18);
      crypto.getRandomValues(b);
      t = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
      if (store) store.setItem('h5.onlineToken', t);
    }
    return t;
  };

  var getJson = function (path, opts) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 10000) : null;
    return fetch(server() + path, Object.assign({ signal: ctl ? ctl.signal : undefined }, opts || {}))
      .then(function (r) {
        clearTimeout(timer);
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) { var e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
          return j;
        });
      }, function (e) { clearTimeout(timer); throw new Error("The game server didn't answer."); });
  };
  var postJson = function (path, body) {
    return getJson(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  };

  // ---- the master server -----------------------------------------------------------------
  var list = function (q) {
    var t0 = Date.now();
    return getJson('/lobbies' + (q ? '?q=' + encodeURIComponent(String(q).slice(0, 80)) : '')).then(function (j) {
      var rtt = Date.now() - t0;
      return (Array.isArray(j.rooms) ? j.rooms : []).map(function (r) { r.ping = rtt + (r.hostRtt || 0); return r; });
    });
  };
  var create = function (opts) { return postJson('/rooms', opts).then(function (j) { return j.code; }); };
  var info = function (code) { return getJson('/rooms/' + encodeURIComponent(code)); };
  var CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
  var cleanCode = function (s) { s = String(s || '').trim().toUpperCase(); return CODE_RE.test(s) ? s : null; };

  // ---- a room ---------------------------------------------------------------------------------
  // connect(code, {name, color, password}) -> a room: on(event, fn) for 'welcome', 'room', 'chat',
  // 'notice', 'start', 'host', 'error', 'kicked', 'bye', 'closed' (code), 'packet' (peer, bytes);
  // send(type, fields); packet(peer, bytes); close().
  var connect = function (code, me) {
    var listeners = {};
    var emit = function (ev, a, b) { (listeners[ev] || []).forEach(function (f) { try { f(a, b); } catch (e) { console.log('[ONLINE] ' + e); } }); };
    var ws = new WebSocket(wsBase() + '/rooms/' + code + '/ws');
    ws.binaryType = 'arraybuffer';
    var room = { code: code, you: null, peer: null, view: null, rtt: 0, open: false };
    var pinger = null;
    var say = function (m) { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
    ws.onopen = function () {
      room.open = true;
      say({ type: 'hello', name: me.name, color: me.color, password: me.password || '', token: token() });
      pinger = setInterval(function () { say({ type: 'ping', t: Date.now() }); }, 2000);
    };
    ws.onmessage = function (ev) {
      if (typeof ev.data !== 'string') {
        var bytes = new Uint8Array(ev.data);
        if (bytes.length >= 2) emit('packet', bytes[0], bytes.subarray(1));
        return;
      }
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!m || typeof m.type !== 'string') return;
      if (m.type === 'pong') { room.rtt = Math.max(0, Date.now() - (m.t || 0)); say({ type: 'rtt', rtt: room.rtt }); return; }
      if (m.type === 'welcome') { room.you = m.you; room.peer = m.peer; room.view = m.room; }
      if (m.type === 'room') room.view = m.room;
      if (m.type === 'host' && m.member === room.you) room.peer = 0;
      emit(m.type, m);
    };
    ws.onclose = function (ev) { room.open = false; clearInterval(pinger); emit('closed', ev.code || 1000); };
    ws.onerror = function () { /* the close follows */ };
    room.on = function (ev, f) { (listeners[ev] = listeners[ev] || []).push(f); return room; };
    room.send = function (type, fields) { say(Object.assign({ type: type }, fields || {})); };
    room.packet = function (peer, bytes) {
      if (ws.readyState !== 1 || ws.bufferedAmount > 512 * 1024) return;
      var out = new Uint8Array(bytes.length + 1);
      out[0] = peer;
      out.set(bytes, 1);
      ws.send(out);
    };
    room.host = function () { return !!(room.view && room.view.host === room.you); };
    room.close = function () {
      clearInterval(pinger);
      if (ws.readyState === 1) say({ type: 'leave' });
      try { ws.close(); } catch (e) { /* gone */ }
    };
    return room;
  };

  // ---- the score board ------------------------------------------------------------------------
  var scoreStart = function (mode) { return postJson('/scores/start', { mode: mode }).then(function (j) { return j.token; }); };
  var scoreSubmit = function (result) { return postJson('/scores', result); };
  var scores = function (period, mode) {
    return getJson('/scores?period=' + (period === 'week' ? 'week' : 'all') + (mode ? '&mode=' + encodeURIComponent(mode) : ''));
  };
  var recent = function () { return getJson('/scores/recent'); };

  // ---- the ladder log, read for one player's kills and deaths ---------------------------------------
  // Lines as the game prints them with CONSOLE_LADDER_LOG 1: "[L] DEATH_FRAG <prey> <hunter>",
  // "[L] DEATH_SUICIDE <prey>", "[L] DEATH_TEAMKILL <prey> <hunter>", "[L] MATCH_WINNER <team> <players...>".
  var tally = function () {
    var t = { kills: 0, deaths: 0, winners: null, log: {} };
    t.line = function (s, me) {
      var m = /^\[L\] (\S+)(?: (.*))?$/.exec(String(s));
      if (!m || !me) return;
      var a = (m[2] || '').split(' ');
      if (m[1] === 'DEATH_FRAG') { if (a[1] === me) t.kills++; if (a[0] === me) t.deaths++; }
      else if (m[1] === 'DEATH_SUICIDE' || m[1] === 'DEATH_TEAMKILL') { if (a[0] === me) t.deaths++; }
      else if (m[1] === 'MATCH_WINNER') t.winners = a.slice(1);
    };
    return t;
  };

  return {
    server: server, list: list, create: create, info: info, connect: connect, cleanCode: cleanCode,
    scoreStart: scoreStart, scoreSubmit: scoreSubmit, scores: scores, recent: recent, tally: tally,
    devPage: devPage, SERVER: SERVER,
  };
})();
if (typeof window !== 'undefined') window.AAOnline = AAOnline;
