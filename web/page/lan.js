// web/page/lan.js -- LOCAL GAMES: Wi-Fi lobbies and Bluetooth.
//
// A local game is hosted by one player's own game (sg_HostGame: the engine runs
// the match as a server and plays in it) and joined by the others. The
// datagrams between them never touch the relay:
//
//   * Wi-Fi: a WebRTC data channel per joiner, unordered with no retransmits,
//     so it behaves like the UDP the game expects. The relay's lobby
//     (bridge/lobby.mjs) only introduces the two pages: it lists games on the
//     same network, hands out room codes and passes the WebRTC offer, answer
//     and ICE candidates. No STUN or TURN server is used, so a link only forms
//     on one local network.
//   * Online rooms (web/page/online.js): the game server's room, a Durable
//     Object, relays the datagrams over each page's room WebSocket, framed
//     [peer][datagram] (server/src/room.js); the host is peer 0.
//   * Bluetooth: in the Android app only, through its AABluetooth bridge
//     (MainActivity.java): an RFCOMM socket per joiner, carrying the same
//     datagrams length-prefixed.
//
// To the game each peer is a host name: "p2p-host" for the joiner (it joins
// p2p-host:4534), "p2p-<id>" on the host. web/library_bridge.js asks this file
// whether a local game is set up (active), binds sockets without the relay,
// and hands it every datagram (send); incoming ones go back through the
// bridge's deliver(), which only enqueues.
var AALan = (function () {
  'use strict';

  var HOST_PORT = 4534;   // the port the joiner's game sends to
  var PEER_PORT = 4535;   // the port the host's game sees every joiner on
  var MAX_BUFFERED = 256 * 1024;

  var mode = null;        // null | 'host' | 'join'
  var kind = null;        // 'wifi' | 'bt'
  var bridge = null;
  var handles = [];       // the game's bound sockets, oldest first
  var peers = {};         // 'p2p-...' -> { send(bytes), close(), handle, port }
  var lobby = null;       // the lobby WebSocket
  var roomSend = null;    // an online room: function (peer, bytes)
  var code = null;
  var listeners = {};
  var log = function (s) { try { console.log('[LAN] ' + s); } catch (e) { /* no console */ } };
  var emit = function (ev, a) { (listeners[ev] || []).forEach(function (f) { try { f(a); } catch (e) { log('listener: ' + e); } }); };
  var on = function (ev, f) { (listeners[ev] = listeners[ev] || []).push(f); };

  // ---- what web/library_bridge.js calls ---------------------------------------
  var active = function () { return mode !== null; };
  var attach = function (b) { bridge = b; };
  var bound = function (h) { if (handles.indexOf(h) < 0) handles.push(h); };
  var closed = function (h) { handles = handles.filter(function (x) { return x !== h; }); };
  var counts = { tx: 0, rx: 0, txLost: 0, rxLost: 0 };
  var send = function (h, addr, port, bytes) {
    var p = peers[addr];
    if (!p) { counts.txLost++; return false; }
    counts.tx++;
    p.handle = h;
    if (mode === 'join') p.port = port;
    p.send(bytes);
    return true;
  };
  // a datagram from a peer, to one of the game's sockets
  var receive = function (name, bytes) {
    var p = peers[name];
    if (!p || !bridge) { counts.rxLost++; return; }
    // the socket that last sent to this peer; for a joiner the host has not
    // answered yet, the newest socket (the listening one is bound last)
    var h = p.handle !== undefined ? p.handle : handles[handles.length - 1];
    if (h === undefined) { counts.rxLost++; return; }
    counts.rx++;
    bridge.deliver(h, name, mode === 'join' ? (p.port || HOST_PORT) : PEER_PORT, bytes);
  };

  var reset = function () {
    for (var k in peers) { try { peers[k].close(); } catch (e) { /* gone */ } }
    peers = {};
    if (lobby) { try { lobby.onclose = null; lobby.close(); } catch (e) { /* gone */ } }
    lobby = null;
    roomSend = null;
    if (kind === 'bt' && window.AABluetooth) { try { window.AABluetooth.stop(); } catch (e) { /* bridge gone */ } }
    if (kind === 'udp' && window.AALanUdp) { try { window.AALanUdp.stop(); } catch (e) { /* bridge gone */ } }
    mode = null; kind = null; code = null;
    handles = [];
    if (window.AALan) window.AALan.attached = false;
  };
  var stop = function () { if (mode) log('stopped'); reset(); emit('state'); };
  var peerCount = function () { return Object.keys(peers).length; };

  // ---- Wi-Fi: the lobby and WebRTC ---------------------------------------------
  // The lobby lives on the relay, at /lobby next to the relay's own path.
  var lobbyUrl = function (relay) {
    if (!relay || !/^wss?:\/\//.test(relay)) return null;
    try {
      var u = new URL(relay);
      u.pathname = u.pathname.replace(/\/+$/, '') + '/lobby';
      u.search = '';
      return u.toString();
    } catch (e) { return null; }
  };
  var openLobby = function (relay) {
    return new Promise(function (resolve, reject) {
      var url = lobbyUrl(relay);
      if (!url) { reject(new Error('No relay set (Settings).')); return; }
      var ws;
      try { ws = new WebSocket(url); } catch (e) { reject(new Error('The relay could not be reached.')); return; }
      var t = setTimeout(function () { try { ws.close(); } catch (e) { /* gone */ } reject(new Error('The relay did not answer.')); }, 8000);
      ws.onopen = function () { clearTimeout(t); resolve(ws); };
      ws.onerror = function () { clearTimeout(t); reject(new Error('The relay could not be reached.')); };
    });
  };
  var say = function (ws, m) { try { ws.send(JSON.stringify(m)); } catch (e) { /* gone */ } };
  var parse = function (ev) { try { return JSON.parse(ev.data); } catch (e) { return null; } };

  var RTC_CONFIG = { iceServers: [] };
  // One data channel, wrapped as a peer.
  var channelPeer = function (name, pc, dc) {
    dc.binaryType = 'arraybuffer';
    var p = {
      handle: undefined, port: undefined,
      send: function (bytes) { if (dc.readyState === 'open' && dc.bufferedAmount < MAX_BUFFERED) dc.send(bytes); },
      close: function () { try { dc.close(); } catch (e) { /* gone */ } try { pc.close(); } catch (e) { /* gone */ } },
    };
    dc.onmessage = function (ev) { receive(name, new Uint8Array(ev.data)); };
    return p;
  };
  var signalTo = function (ws, to, pc) {
    pc.onicecandidate = function (ev) { if (ev.candidate) say(ws, { t: 'signal', to: to, data: { cand: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate } }); };
  };

  // Host on Wi-Fi: resolves with the room code once the lobby is open.
  var hostWifi = function (relay, name) {
    reset();
    return openLobby(relay).then(function (ws) {
      return new Promise(function (resolve, reject) {
        lobby = ws;
        var links = {};  // lobby peer id -> RTCPeerConnection
        ws.onmessage = function (ev) {
          var m = parse(ev);
          if (!m) return;
          if (m.t === 'hosted') { code = m.code; mode = 'host'; kind = 'wifi'; log('hosting ' + code); emit('state'); resolve(code); }
          else if (m.t === 'error') { if (!code) reject(new Error(m.msg.charAt(0).toUpperCase() + m.msg.slice(1) + '.')); else log('lobby: ' + m.msg); }
          else if (m.t === 'peer') {
            var pc = new RTCPeerConnection(RTC_CONFIG);
            links[m.id] = pc;
            signalTo(ws, m.id, pc);
            pc.ondatachannel = function (e) {
              var name = 'p2p-' + m.id;
              var dc = e.channel;
              dc.onopen = function () { peers[name] = channelPeer(name, pc, dc); log('player linked (' + name + ')'); emit('state'); };
              dc.onclose = function () { if (peers[name]) { delete peers[name]; log('player left (' + name + ')'); emit('state'); } };
            };
          } else if (m.t === 'signal') {
            var link = links[m.from];
            if (!link || !m.data) return;
            if (m.data.sdp) {
              link.setRemoteDescription(m.data.sdp)
                .then(function () { return link.createAnswer(); })
                .then(function (a) { return link.setLocalDescription(a); })
                .then(function () { say(ws, { t: 'signal', to: m.from, data: { sdp: link.localDescription } }); })
                .catch(function (e) { log('answer failed: ' + e); });
            } else if (m.data.cand) {
              link.addIceCandidate(m.data.cand).catch(function () { /* stale */ });
            }
          } else if (m.t === 'gone') {
            var gone = links[m.id];
            delete links[m.id];
            // the data channel may outlive the lobby connection; only a link
            // that never opened is dropped here
            if (gone && !peers['p2p-' + m.id]) { try { gone.close(); } catch (e) { /* gone */ } }
          }
        };
        ws.onclose = function () { if (lobby === ws) { lobby = null; log('lobby connection closed'); } };
        say(ws, { t: 'host', name: name });
      });
    });
  };

  // The games on this network.
  var listWifi = function (relay) {
    return openLobby(relay).then(function (ws) {
      return new Promise(function (resolve) {
        var t = setTimeout(function () { ws.close(); resolve([]); }, 5000);
        ws.onmessage = function (ev) {
          var m = parse(ev);
          if (m && m.t === 'lobbies') { clearTimeout(t); ws.close(); resolve(Array.isArray(m.list) ? m.list : []); }
        };
        say(ws, { t: 'list' });
      });
    });
  };

  // Join on Wi-Fi: resolves once the direct link is open; the game then joins p2p-host.
  var joinWifi = function (relay, roomCode) {
    reset();
    return openLobby(relay).then(function (ws) {
      return new Promise(function (resolve, reject) {
        lobby = ws;
        var pc = null;
        var done = false;
        var fail = function (msg) { if (done) return; done = true; reset(); emit('state'); reject(new Error(msg)); };
        var timer = setTimeout(function () { fail("Couldn't reach that game."); }, 15000);
        ws.onmessage = function (ev) {
          var m = parse(ev);
          if (!m) return;
          if (m.t === 'error') { clearTimeout(timer); fail(m.msg.charAt(0).toUpperCase() + m.msg.slice(1) + '.'); }
          else if (m.t === 'closed') { if (!done) { clearTimeout(timer); fail('That game has ended.'); } }
          else if (m.t === 'joined') {
            code = m.code;
            pc = new RTCPeerConnection(RTC_CONFIG);
            signalTo(ws, 'host', pc);
            var dc = pc.createDataChannel('aa', { ordered: false, maxRetransmits: 0 });
            dc.onopen = function () {
              if (done) return;
              done = true;
              clearTimeout(timer);
              mode = 'join'; kind = 'wifi';
              peers['p2p-host'] = channelPeer('p2p-host', pc, dc);
              log('linked to ' + code);
              emit('state');
              resolve(code);
            };
            dc.onclose = function () { if (peers['p2p-host']) { delete peers['p2p-host']; log('link to the host closed'); emit('state'); } };
            pc.createOffer()
              .then(function (o) { return pc.setLocalDescription(o); })
              .then(function () { say(ws, { t: 'signal', to: 'host', data: { sdp: pc.localDescription } }); })
              .catch(function (e) { clearTimeout(timer); fail('WebRTC failed: ' + e); });
          } else if (m.t === 'signal' && pc && m.data) {
            if (m.data.sdp) pc.setRemoteDescription(m.data.sdp).catch(function (e) { log('remote description: ' + e); });
            else if (m.data.cand) pc.addIceCandidate(m.data.cand).catch(function () { /* stale */ });
          }
        };
        say(ws, { t: 'join', code: String(roomCode || '').trim().toUpperCase() });
      });
    });
  };

  // ---- online rooms (web/page/online.js) -----------------------------------------
  var roomPeer = function (peer) {
    return {
      handle: undefined, port: undefined,
      send: function (bytes) { if (roomSend) roomSend(peer, bytes); },
      close: function () { /* the room's socket is online.js's */ },
    };
  };
  // Host a room's game: every member's datagrams come as p2p-<their peer>.
  var hostRoom = function (send) {
    reset();
    roomSend = send;
    mode = 'host'; kind = 'room';
    log('hosting an online room');
    emit('state');
  };
  // Join a room's game: the host is p2p-host, peer 0.
  var joinRoom = function (send) {
    reset();
    roomSend = send;
    mode = 'join'; kind = 'room';
    peers['p2p-host'] = roomPeer(0);
    log('joining an online room');
    emit('state');
  };
  // A datagram from the room: [peer][datagram] already split.
  var roomPacket = function (peer, bytes) {
    if (kind !== 'room') return;
    var name = mode === 'host' ? 'p2p-' + peer : 'p2p-host';
    if (mode === 'host' && !peers[name]) peers[name] = roomPeer(peer);
    receive(name, bytes);
  };

  // The host tells the lobby how many are playing, for the list.
  var players = function (n) {
    if (lobby && mode === 'host') say(lobby, { t: 'players', n: n });
    if (kind === 'udp' && mode === 'host' && udp()) { try { udp().players(String(n)); } catch (e) { /* gone */ } }
  };

  // ---- Bluetooth (the Android app's AABluetooth bridge) ----------------------------
  var bt = function () { return typeof window !== 'undefined' && window.AABluetooth ? window.AABluetooth : null; };
  var btAvailable = function () { var b = bt(); try { return !!(b && b.available()); } catch (e) { return false; } };
  var b64 = function (bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  };
  var unb64 = function (text) {
    var s = atob(text), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  };
  var btPeer = function (id) {
    return {
      handle: undefined, port: undefined,
      send: function (bytes) { try { bt().send(id, b64(bytes)); } catch (e) { /* link gone */ } },
      close: function () { try { bt().close(id); } catch (e) { /* link gone */ } },
    };
  };
  var btWait = null;     // the pending join or host promise's callbacks
  var btDevices = [];
  // Events from MainActivity.java, through evaluateJavascript.
  var btEvent = function (ev, a, b) {
    if (ev === 'data') {
      var name = mode === 'join' ? 'p2p-host' : 'p2p-' + a;
      receive(name, unb64(b));
      return;
    }
    log('bluetooth ' + ev + (a ? ' ' + a : ''));
    if (ev === 'listening') { if (btWait && btWait.host) { mode = 'host'; kind = 'bt'; var w = btWait; btWait = null; emit('state'); w.resolve(); } }
    else if (ev === 'peer') { peers['p2p-' + a] = btPeer(a); emit('state'); }
    else if (ev === 'device') { btDevices.push({ address: a, name: b || a }); emit('devices', btDevices.slice()); }
    else if (ev === 'scandone') emit('scandone', btDevices.slice());
    else if (ev === 'connected') {
      if (btWait && !btWait.host) { mode = 'join'; kind = 'bt'; peers['p2p-host'] = btPeer(a); var j = btWait; btWait = null; emit('state'); j.resolve(); }
    } else if (ev === 'closed') {
      var n = mode === 'join' ? 'p2p-host' : 'p2p-' + a;
      if (peers[n]) { delete peers[n]; emit('state'); }
    } else if (ev === 'error') {
      if (btWait) { var x = btWait; btWait = null; reset(); emit('state'); x.reject(new Error(a || 'Bluetooth failed.')); }
      else emit('error', a);
    }
  };
  var btHost = function (name) {
    reset();
    return new Promise(function (resolve, reject) {
      if (!btAvailable()) { reject(new Error('No Bluetooth.')); return; }
      btWait = { host: true, resolve: resolve, reject: reject };
      bt().host(String(name || ''));
    });
  };
  var btScan = function () {
    btDevices = [];
    if (!btAvailable()) return false;
    bt().scan();
    return true;
  };
  var btJoin = function (address) {
    reset();
    return new Promise(function (resolve, reject) {
      if (!btAvailable()) { reject(new Error('No Bluetooth.')); return; }
      btWait = { host: false, resolve: resolve, reject: reject };
      bt().connect(String(address));
    });
  };

  // ---- Wi-Fi with no relay: real UDP in the apps (window.AALanUdp) ---------------
  // The Android app (LocalUdp.java) and the desktop app (app/desktop/lan-udp.js)
  // can open real sockets. The host listens on the game port and answers
  // discovery broadcasts; joiners find it and send straight to it. A stock
  // Armagetron client on the network can join a host too, at its address:4534.
  var udp = function () { return typeof window !== 'undefined' && window.AALanUdp ? window.AALanUdp : null; };
  var udpAvailable = function () { var u = udp(); try { return !!(u && u.available()); } catch (e) { return false; } };
  var udpName = function (addr) { return 'p2p-' + String(addr).replace(/[^0-9A-Za-z]/g, '-'); };
  var udpPeer = function (ip, port) {
    return {
      handle: undefined, port: undefined,
      send: function (bytes) { try { udp().send(ip, String(port), b64(bytes)); } catch (e) { /* gone */ } },
      close: function () { /* nothing per peer: UDP has no links */ },
    };
  };
  var udpWait = null;
  var udpFound = [];
  var udpInfo = { port: 0, ips: [] };
  var udpEvent = function (ev, a, b) {
    if (ev === 'data') {
      if (mode === 'join') { receive('p2p-host', unb64(b)); return; }
      if (mode !== 'host') return;
      var name = udpName(a);
      if (!peers[name]) {
        var i = String(a).lastIndexOf(':');
        peers[name] = udpPeer(a.slice(0, i), a.slice(i + 1));
        log('player at ' + a);
        emit('state');
      }
      receive(name, unb64(b));
      return;
    }
    log('udp ' + ev + (a ? ' ' + a : ''));
    if (ev === 'listening') {
      udpInfo = { port: +a, ips: String(b || '').split(',').filter(Boolean) };
      if (udpWait && udpWait.host) { mode = 'host'; kind = 'udp'; var w = udpWait; udpWait = null; emit('state'); w.resolve(udpInfo); }
    } else if (ev === 'ready') {
      if (udpWait && !udpWait.host) { mode = 'join'; kind = 'udp'; peers['p2p-host'] = udpPeer(udpWait.ip, udpWait.port); var j = udpWait; udpWait = null; emit('state'); j.resolve(); }
    } else if (ev === 'found') {
      try { udpFound.push(JSON.parse(a)); } catch (e) { return; }
      emit('found', udpFound.slice());
    } else if (ev === 'scandone') {
      var list = udpFound.slice();
      emit('scandone-udp', list);
      if (udpScanDone) { var d = udpScanDone; udpScanDone = null; d(list); }
    } else if (ev === 'error') {
      if (udpWait) { var x = udpWait; udpWait = null; reset(); emit('state'); x.reject(new Error(a || 'Network error.')); }
      else emit('error', a);
    }
  };
  var udpScanDone = null;
  var hostUdp = function (name) {
    reset();
    return new Promise(function (resolve, reject) {
      if (!udpAvailable()) { reject(new Error('Not available here.')); return; }
      udpWait = { host: true, resolve: resolve, reject: reject };
      udp().host(String(name || ''));
    });
  };
  var listUdp = function () {
    return new Promise(function (resolve) {
      if (!udpAvailable()) { resolve([]); return; }
      udpFound = [];
      udpScanDone = resolve;
      udp().scan();
      setTimeout(function () { if (udpScanDone === resolve) { udpScanDone = null; resolve(udpFound.slice()); } }, 4000);
    });
  };
  var joinUdp = function (ip, port) {
    reset();
    return new Promise(function (resolve, reject) {
      if (!udpAvailable()) { reject(new Error('Not available here.')); return; }
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip))) { reject(new Error('Enter an address like 192.168.1.20.')); return; }
      udpWait = { host: false, ip: String(ip), port: +port || HOST_PORT, resolve: resolve, reject: reject };
      udp().join();
    });
  };
  if (typeof window !== 'undefined' && window.AALanUdp && window.AALanUdp.onEvent) {
    try { window.AALanUdp.onEvent(udpEvent); } catch (e) { /* no events */ }
  }

  return {
    // the bridge's side
    active: active, attach: attach, bound: bound, closed: closed, send: send, attached: false,
    // the menus' side
    hostWifi: hostWifi, listWifi: listWifi, joinWifi: joinWifi, players: players, stop: stop,
    hostRoom: hostRoom, joinRoom: joinRoom, roomPacket: roomPacket,
    btAvailable: btAvailable, btHost: btHost, btScan: btScan, btJoin: btJoin, bt: btEvent,
    udpAvailable: udpAvailable, hostUdp: hostUdp, listUdp: listUdp, joinUdp: joinUdp, udp: udpEvent,
    udpInfo: function () { return udpInfo; },
    on: on, mode: function () { return mode; }, kind: function () { return kind; },
    code: function () { return code; }, peerCount: peerCount, lobbyUrl: lobbyUrl,
    stats: function () { return { mode: mode, kind: kind, handles: handles.slice(), peers: Object.keys(peers), tx: counts.tx, rx: counts.rx, txLost: counts.txLost, rxLost: counts.rxLost }; },
    HOST: 'p2p-host:' + HOST_PORT,
  };
})();
if (typeof window !== 'undefined') window.AALan = AALan;
