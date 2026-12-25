// Local games over the Wi-Fi with no relay: real UDP, from the desktop app's
// main process (web/page/lan.js talks to it as window.AALanUdp, preload.js).
//
// A host binds the game port (4534, or any free one) and answers discovery
// queries on DISCOVERY_PORT. A joiner broadcasts "AAH5?" there on every local
// network and lists the hosts that answer "AAH5!" + JSON. After that the game's
// own datagrams go straight between the two machines -- the same UDP a stock
// Armagetron server speaks, so a stock client on the network can join too.
//
// The Android app has the same thing in Java (LocalUdp.java); the protocol is
// shared, so phones and desktops find each other.
'use strict';
const dgram = require('node:dgram');
const os = require('node:os');

const GAME_PORT = 4534;
const DISCOVERY_PORT = 4539;
const QUERY = Buffer.from('AAH5?');
const ANSWER = 'AAH5!';
const SCAN_MS = 1800;

// The IPv4 addresses of this machine, and the broadcast address of each network.
function localNetworks() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = String(a.netmask || '255.255.255.0').split('.').map(Number);
      const bcast = ip.map((b, i) => (b | (~mask[i] & 255)) & 255).join('.');
      out.push({ address: a.address, broadcast: bcast });
    }
  }
  return out;
}

class LanUdp {
  // emit(event, a, b): 'listening' port ips | 'found' json | 'scandone' |
  // 'ready' | 'data' "ip:port" base64 | 'error' message
  constructor(emit, { gamePort = GAME_PORT, discoveryPort = DISCOVERY_PORT, scanTargets = null } = {}) {
    this.emit = emit;
    this.gamePort = gamePort;
    this.discoveryPort = discoveryPort;
    this.scanTargets = scanTargets;   // tests: where to send queries instead of the broadcasts
    this.game = null;
    this.discovery = null;
    this.scanner = null;
    this.info = { n: '', p: 0, c: 1 };
  }

  openGame(port) {
    return new Promise((resolve, reject) => {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: false });
      s.once('error', (e) => { s.close(); reject(e); });
      s.bind(port, () => {
        s.removeAllListeners('error');
        s.on('error', (e) => this.emit('error', 'Network error: ' + e.code));
        s.on('message', (msg, r) => this.emit('data', r.address + ':' + r.port, msg.toString('base64')));
        resolve(s);
      });
    });
  }

  async host(name) {
    this.stop();
    try {
      try { this.game = await this.openGame(this.gamePort); } catch (e) { this.game = await this.openGame(0); }
    } catch (e) {
      this.emit('error', "Couldn't open a network port.");
      return;
    }
    const port = this.game.address().port;
    this.info = { n: String(name || '').slice(0, 32), p: port, c: 1 };
    const d = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.discovery = d;
    d.on('error', () => { /* discovery is optional: joining by address still works */ });
    d.on('message', (msg, r) => {
      if (msg.length === QUERY.length && msg.equals(QUERY)) {
        d.send(Buffer.from(ANSWER + JSON.stringify(this.info)), r.port, r.address);
      }
    });
    d.bind(this.discoveryPort, () => { try { d.setBroadcast(true); } catch (e) { /* fine */ } });
    this.emit('listening', String(port), localNetworks().map((n) => n.address).join(','));
  }

  players(n) {
    const c = Math.floor(Number(n));
    if (c >= 0 && c <= 64) this.info.c = c;
  }

  scan() {
    if (this.scanner) { try { this.scanner.close(); } catch (e) { /* closed */ } }
    const s = dgram.createSocket('udp4');
    this.scanner = s;
    const seen = new Set();
    s.on('error', () => { /* a broadcast refused: the others may still answer */ });
    s.on('message', (msg, r) => {
      const text = msg.toString('utf8');
      if (!text.startsWith(ANSWER)) return;
      let info;
      try { info = JSON.parse(text.slice(ANSWER.length)); } catch (e) { return; }
      const key = r.address + ':' + info.p;
      if (seen.has(key)) return;
      seen.add(key);
      this.emit('found', JSON.stringify({ ip: r.address, port: Number(info.p) || GAME_PORT, name: String(info.n || ''), players: Number(info.c) || 1 }));
    });
    s.bind(0, () => {
      try { s.setBroadcast(true); } catch (e) { /* fine */ }
      const targets = this.scanTargets || ['255.255.255.255'].concat(localNetworks().map((n) => n.broadcast));
      const ask = () => { for (const t of new Set(targets)) s.send(QUERY, this.discoveryPort, t, () => {}); };
      ask();
      setTimeout(ask, 500);
      setTimeout(() => {
        if (this.scanner === s) { this.scanner = null; try { s.close(); } catch (e) { /* closed */ } }
        this.emit('scandone');
      }, SCAN_MS);
    });
  }

  async join() {
    this.stop();
    try { this.game = await this.openGame(0); } catch (e) { this.emit('error', "Couldn't open a network port."); return; }
    this.emit('ready');
  }

  send(ip, port, base64) {
    if (!this.game) return;
    const p = Number(port);
    if (!(p > 0 && p < 65536) || !/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip))) return;
    this.game.send(Buffer.from(String(base64), 'base64'), p, String(ip));
  }

  stop() {
    for (const k of ['game', 'discovery', 'scanner']) {
      if (this[k]) { try { this[k].close(); } catch (e) { /* closed */ } this[k] = null; }
    }
  }
}

module.exports = { LanUdp, localNetworks, GAME_PORT, DISCOVERY_PORT };
