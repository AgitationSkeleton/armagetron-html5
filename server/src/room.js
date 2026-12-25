// A room: the lobby where players gather and the games they then play, one Durable Object for
// each (named by the room's code), as ShareDoom's rooms. Everyone in it is connected by a
// WebSocket.
//
// The game runs on the host's browser: its engine hosts the match (sg_HostGame) and the others'
// engines join it; the room only relays the game's UDP datagrams as binary WebSocket messages
// (web/page/lan.js, the 'room' link). A member's number in the room is its `peer`: the host is
// 0, the others 1..250. Binary messages are one byte of peer, then the datagram:
//   from the host:    [to peer][datagram]   -> that member gets [0][datagram]
//   from the others:  [0][datagram]         -> the host gets [their peer][datagram]
// (a member only talks to the host; datagrams go only to and from members in the game).
//
// The room stays open while anyone is in it. When the host leaves, the member who came next
// becomes the host (peer 0 from then on); a game under way ends (its server was the old host's
// page) and everyone is back in the lobby. A member whose connection drops has GRACE_MS to come
// back with the same token and keeps their place; a host in a game only HOST_GRACE_MS, and a host
// in a game not heard from for HOST_SILENT_MS is gone.
//
// Slots: up to MAX_PLAYERS people, plus bots by the host's quota (bots never fill a room: the
// list shows people, with the bots beside them). In the lobby the slots come from the members
// (their names and cycle colours); in a game from the host's engine (roster), which knows every
// rider's colour, team and whether it is alive.
//
// JSON messages from the page:
//   hello {name, token, password, color: '#rrggbb'}   first, always
//   ping {t}  rtt {rtt}  chat {text}  ready {ready}  leave {}  profile {name, color}
//   joingame {}  leavegame {}         a member in the room during a game: in, or out of it
//   settings {name, game, botQuota, readyUp}  access {access, password}  kick {member}
//   start {}  ended {}  roster {players: [{n, c, t, tn, ai, a, s}]}            (the host)
//   results {rows: [{name, kills, deaths, win}], secs}   the host's game counted the match (the
//                                     host's engine is the only one that sees every kill)
// From the room:
//   welcome {you, peer, room}  room {room}  notice {text}  pong {t}
//   chat {from, name, text}  joined {member, name}  left {member, name}
//   start {game, players: [{id, name, peer}], dropin}   (dropin: only to a member joining a game
//                                     under way)
//   host {member, name, from}         the host left and this member is the host now
//   results {rows, secs}              the match's results, from the host (each page records its own)
//   error {reason}  kicked {}  bye {reason}
// Close codes: 4001 password, 4002 full, 4003 kicked, 4004 silent, 4007 too many wrong passwords
// (after error {reason: 'rate'}), 4008 too many sockets waiting for their hello (in all, or from
// one address), or no hello in time. Kicks ban the token and the address (not the host's own).
// A socket whose member has left, was kicked or was replaced by a newer socket is not heard any
// more (a client that ignores the close could otherwise go on talking as that member).

import { DurableObject } from 'cloudflare:workers';
import { json, allowedOrigin, sha256Hex, cleanName, clientIp, ipKey, visible, readBody } from './http.js';
import { discord, plain, lasted, gameText } from './discord.js';
import { Limiter } from './guard.js';

const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/;
export const MAX_PLAYERS = 8;
const MAX_BOTS = 8;
const MAX_ROSTER = 24;
const GRACE_MS = 10000;
const HOST_GRACE_MS = 3000;
const HOST_SILENT_MS = 6000;
const EMPTY_MS = 60000;
const HEARTBEAT_MS = 15000;
const SILENT_MS = 60000;        // pages ping every 2 s
const SWEEP_MS = 2000;
const SETTINGS_LOG_MS = 8000;
const MAX_PACKET = 4096;        // (the game's datagrams are under 1.5 KB)
const MAX_PEER = 250;
const CHAT_MAX = 120;
const JSON_PER_S = 20;
const MAX_WAITING = 16;
const WAITING_PER_IP = 4;       // (one address cannot fill the room's waiting places)
const HELLO_MS = 10000;
const PASS_FAILS_IP = 5;
const PASS_FAILS_ROOM = 30;
const PASS_WINDOW_MS = 60000;
const MAX_BANNED = 64;
const LOG_MAX = 12;             // owner's log lines a room may send in LOG_WINDOW_MS (made and
const LOG_WINDOW_MS = 10 * 60000;  // closed always go)
// datagrams per second: the host sends a few dozen a second to each member
const PACKETS_PER_S = { host: 1500, member: 250 };
const ACCESS = ['public', 'password', 'invite'];
const ACCESS_NAMES = { public: 'public', password: 'with a password', invite: 'invite only' };
// The game as the host chose it (web/page/arenas.js has the arenas; 'random' is a preset the
// host picks when the game starts, since every page has the presets' files).
export const ARENAS = { grid: 'Open grid', pillars: 'Pillars', crossroads: 'Crossroads', core: 'Core', halls: 'Halls',
  rings: 'Rings', islands: 'Islands', gates: 'Gates', random: 'Random' };
const SIZES = ['small', 'medium', 'large', 'huge'];
const MODES = ['deathmatch', 'rounds'];
const TEAMS = ['ffa', 'teams'];
const DEFAULT_GAME = { mode: 'deathmatch', arena: 'grid', size: 'medium', time: 5, score: 25, teams: 'ffa' };

export function newCode() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}

function randomId(n = 8) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return [...b].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}

const int = (v, lo, hi) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : undefined);
const color = (v) => (typeof v === 'string' && COLOR_RE.test(v.toLowerCase()) ? v.toLowerCase() : null);

// The game a host chose: only known values.
export function cleanGame(g) {
  if (!g || typeof g !== 'object') return { ...DEFAULT_GAME, arenaName: ARENAS[DEFAULT_GAME.arena] };
  const arena = Object.hasOwn(ARENAS, g.arena) ? g.arena : DEFAULT_GAME.arena;
  const out = {
    mode: MODES.includes(g.mode) ? g.mode : DEFAULT_GAME.mode,
    arena, arenaName: ARENAS[arena],
    size: SIZES.includes(g.size) ? g.size : DEFAULT_GAME.size,
    time: int(g.time, 0, 60) ?? DEFAULT_GAME.time,
    score: int(g.score, 0, 500) ?? DEFAULT_GAME.score,
    teams: TEAMS.includes(g.teams) ? g.teams : DEFAULT_GAME.teams,
  };
  return out;
}

// One rider from the host's engine (aa_web_lobby_players).
function cleanRider(p) {
  if (!p || typeof p !== 'object') return null;
  return { n: cleanName(p.n, 16) || '?', c: color(p.c) || '#888888', t: color(p.t) || '', tn: cleanName(p.tn, 24) || '',
    ai: p.ai ? 1 : 0, a: p.a ? 1 : 0, s: int(p.s, -9999, 99999) || 0 };
}

// ---- the Worker's side: making a room, finding one, connecting to one -------------------------
export async function handleRooms(request, env, url) {
  const parts = url.pathname.split('/').filter(Boolean);            // rooms, CODE, ws
  if (parts.length === 1 && request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (!origin || !allowedOrigin(env, origin)) return json(env, request, { error: 'origin' }, 403);
    let body = {};
    const t = await readBody(request, 4000);
    if (t === null) return json(env, request, { error: 'too big' }, 413);
    try {
      body = t ? JSON.parse(t) : {};
    } catch (e) {
      // (no settings: a public room)
    }
    if (!body || typeof body !== 'object') body = {};
    const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
    if (!(await lobby.allowMake(ipKey(clientIp(request))))) return json(env, request, { error: 'too many rooms' }, 429);
    for (let i = 0; i < 6; i++) {
      const code = newCode();
      const stub = env.ROOM.get(env.ROOM.idFromName(code));
      const r = await stub.init(code, { access: body.access, password: body.password, name: body.name, game: body.game, botQuota: body.botQuota, readyUp: body.readyUp });
      if (r.ok) return json(env, request, { code });
    }
    return json(env, request, { error: 'busy' }, 503);
  }
  const code = String(parts[1] || '').toUpperCase();
  if (!CODE_RE.test(code)) return json(env, request, { error: 'no such room' }, 404);
  const stub = env.ROOM.get(env.ROOM.idFromName(code));
  if (parts[2] === 'ws' && parts.length === 3) {
    if (request.headers.get('Upgrade') !== 'websocket') return json(env, request, { error: 'expected a WebSocket' }, 426);
    const origin = request.headers.get('Origin');
    if (!origin || !allowedOrigin(env, origin)) return json(env, request, { error: 'origin' }, 403);
    return stub.fetch(request);
  }
  if (parts.length === 2 && request.method === 'GET') return json(env, request, await stub.info());
  return json(env, request, { error: 'not found' }, 404);
}

// ---- the room ---------------------------------------------------------------------------------
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.members = new Map();       // id -> member (see hello)
    this.timers = { grace: {} };
    this.waiting = new Set();       // connections that have not said hello yet
    this.passFails = new Limiter(PASS_WINDOW_MS, 2000);   // address -> times of wrong passwords ('' : the whole room)
    this.logged = new Limiter(LOG_WINDOW_MS, 1);
  }

  async init(code, opts) {
    if (this.room) return { ok: false };
    const access = ACCESS.includes(opts.access) ? opts.access : 'public';
    this.room = {
      code,
      name: cleanName(opts.name, 32) || 'A game',
      access,
      passHash: access === 'password' && opts.password ? await sha256Hex(code + '|' + String(opts.password).slice(0, 64)) : null,
      created: Date.now(),
      host: null,
      inGame: false,
      game: cleanGame(opts.game),
      botQuota: int(opts.botQuota, 0, MAX_BOTS) ?? 2,
      readyUp: opts.readyUp !== false,
      roster: [],
      banned: [],
      nextPeer: 1,
      games: 0,
      version: 0,
      country: null,
    };
    this.expireSoon();
    return { ok: true };
  }

  async info() {
    if (!this.room) return { code: null, exists: false };
    const r = this.room;
    return {
      code: r.code, exists: true, inGame: r.inGame, access: r.access, name: r.name, game: r.game,
      players: this.humans(), bots: r.botQuota, maxPlayers: MAX_PLAYERS,
    };
  }

  players() {
    return [...this.members.values()].sort((a, b) => a.peer - b.peer);
  }

  humans() {
    return this.members.size;
  }

  // The places as the list draws them: in a game the host's roster (every rider as the engine has
  // it), in the lobby the members then the bots to come; then the open places.
  slots() {
    const r = this.room;
    let out;
    if (r.inGame && r.roster.length) {
      out = r.roster.map((p) => ({ k: p.ai ? 'b' : 'h', n: p.n, c: p.c, t: p.t, a: p.a }));
    } else {
      const order = [...this.members.values()].sort((a, b) => (a.id === r.host ? -1 : b.id === r.host ? 1 : a.joined - b.joined));
      out = order.map((m) => ({ k: 'h', n: m.name, c: m.color || '#888888', t: '' }));
      for (let i = 0; i < r.botQuota; i++) out.push({ k: 'b', n: 'Bot', c: '', t: '' });
    }
    const humans = out.filter((s) => s.k === 'h').length;
    for (let i = humans; i < MAX_PLAYERS; i++) out.push({ k: 'e', n: '', c: '', t: '' });
    return out.slice(0, MAX_PLAYERS + MAX_BOTS + 8);
  }

  // ---- connections ------------------------------------------------------------------------------
  async fetch(request) {
    if (!this.room) return new Response('no such room', { status: 404 });
    const pair = new WebSocketPair();
    const [client, ws] = Object.values(pair);
    ws.accept();
    const country = request.cf && typeof request.cf.country === 'string' ? request.cf.country.slice(0, 2).toUpperCase() : null;
    const conn = { ws, member: null, rate: { second: 0, json: 0, packet: 0 }, country, ip: ipKey(clientIp(request)) };
    let fromHere = 0;
    for (const w of this.waiting) if (w.ip === conn.ip) fromHere++;
    if (this.waiting.size >= MAX_WAITING || fromHere >= WAITING_PER_IP) {
      ws.close(4008, 'busy');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.waiting.add(conn);
    setTimeout(() => {
      if (!this.waiting.delete(conn)) return;
      try { ws.close(4008, 'hello'); } catch (e) { /* gone */ }
    }, HELLO_MS);
    ws.addEventListener('message', (ev) => {
      if (!this.live(conn)) return;
      if (typeof ev.data !== 'string') {
        if (ev.data instanceof ArrayBuffer && !conn.reading) return this.packet(conn, ev.data);
        const data = ev.data;
        conn.reading = (conn.reading || Promise.resolve())
          .then(() => (data instanceof ArrayBuffer ? data : data.arrayBuffer()))
          .then((buf) => this.packet(conn, buf), () => {});
        return;
      }
      if (ev.data.length > 8000 || !this.allow(conn, 'json')) return;
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      try {
        this.onMessage(conn, m);
      } catch (e) {
        console.error(e);
        this.send(ws, { type: 'error', reason: 'server' });
      }
    });
    const closed = () => { this.waiting.delete(conn); this.onClose(conn); };
    ws.addEventListener('close', closed);
    ws.addEventListener('error', closed);
    return new Response(null, { status: 101, webSocket: client });
  }

  // Is this socket still heard? Not once its member has gone (left, kicked, dropped, the room
  // closed) or has a newer socket.
  live(conn) {
    const mem = conn.member;
    if (!mem) return true;
    if (this.members.get(mem.id) === mem && mem.ws === conn.ws) return true;
    try { conn.ws.close(4000, 'gone'); } catch (e) { /* already */ }
    return false;
  }

  // The owner's log: at most LOG_MAX lines a room in LOG_WINDOW_MS (a member going in and out of
  // a game, or a host starting and ending games, could otherwise send one a message each).
  log(text, opts, always) {
    if (!always && !this.logged.hit('', LOG_MAX)) return;
    discord(this.env, this.ctx, text, opts);
  }

  allow(conn, kind) {
    const s = Math.floor(Date.now() / 1000);
    const r = conn.rate;
    if (s !== r.second) {
      r.second = s;
      r.json = 0;
      r.packet = 0;
    }
    if (kind === 'json') return ++r.json <= JSON_PER_S;
    const host = conn.member && this.room && conn.member.id === this.room.host;
    return ++r.packet <= PACKETS_PER_S[host ? 'host' : 'member'];
  }

  send(ws, m) {
    try {
      ws.send(JSON.stringify(m));
    } catch (e) {
      // (gone: its close will come)
    }
  }

  broadcast(m) {
    const s = JSON.stringify(m);
    for (const mem of this.members.values()) {
      if (mem.connected && mem.ws) {
        try {
          mem.ws.send(s);
        } catch (e) {
          // (as above)
        }
      }
    }
  }

  // The room as the pages see it (no tokens, no password, no addresses).
  view() {
    const r = this.room;
    return {
      code: r.code, name: r.name, access: r.access, host: r.host, inGame: r.inGame,
      game: r.game, botQuota: r.botQuota, readyUp: r.readyUp !== false, maxPlayers: MAX_PLAYERS, slots: this.slots(),
      roster: r.inGame ? r.roster : [],
      members: this.players().map((m) => ({
        id: m.id, name: m.name, color: m.color, peer: m.peer, ready: m.ready, connected: m.connected, rtt: m.rtt || 0,
        host: m.id === r.host, playing: !!m.playing,
      })),
      version: r.version,
    };
  }

  changed() {
    this.room.version++;
    this.broadcast({ type: 'room', room: this.view() });
    this.tellLobby();
  }

  notice(text) {
    this.broadcast({ type: 'notice', text });
  }

  onMessage(conn, m) {
    if (conn.member) conn.member.heard = Date.now();
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'ping') return this.send(conn.ws, { type: 'pong', t: Number.isFinite(m.t) ? m.t : 0 });
    if (!conn.member) {
      if (m.type === 'hello') return this.hello(conn, m);
      return this.send(conn.ws, { type: 'error', reason: 'hello first' });
    }
    const mem = conn.member;
    const r = this.room;
    if (!r) return;
    const host = mem.id === r.host;
    switch (m.type) {
      case 'rtt':
        mem.rtt = Math.max(0, Math.min(5000, Math.round(Number(m.rtt) || 0)));
        break;
      case 'chat': {
        const now = Date.now();
        mem.chat = (mem.chat || []).filter((t) => now - t < 5000);
        if (mem.chat.length >= 5) return;
        mem.chat.push(now);
        const text = visible(String(m.text || '')).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
        if (text) this.broadcast({ type: 'chat', from: mem.id, name: mem.name, text });
        break;
      }
      case 'ready':
        if (r.inGame) return;
        mem.ready = !!m.ready;
        this.changed();
        break;
      case 'profile': {
        if (r.inGame && mem.playing) return;          // (the game has the name it joined with)
        const name = m.name !== undefined ? cleanName(m.name, 16) || mem.name : mem.name;
        const c = m.color !== undefined ? color(m.color) || mem.color : mem.color;
        if (name === mem.name && c === mem.color) return;
        mem.name = name;
        mem.color = c;
        this.changed();
        break;
      }
      case 'joingame':
        if (!r.inGame || mem.playing || host) return;
        this.dropIn(mem);
        this.changed();
        break;
      case 'leavegame':
        if (!r.inGame || !mem.playing || host) return;
        mem.playing = false;
        this.log(`\u{2796} ${plain(mem.name)} left the game in ${plain(r.name)}`, { silent: true });
        this.changed();
        break;
      case 'settings': {
        if (!host || r.inGame) return;
        let changedGame = false;
        if (m.game !== undefined) {
          const game = cleanGame(m.game);
          if (JSON.stringify(game) !== JSON.stringify(r.game)) {
            r.game = game;
            changedGame = true;
          }
        }
        const name = m.name !== undefined ? cleanName(m.name, 32) || r.name : r.name;
        const quota = m.botQuota !== undefined ? int(m.botQuota, 0, MAX_BOTS) : r.botQuota;
        const readyUp = typeof m.readyUp === 'boolean' ? m.readyUp : r.readyUp !== false;
        if (!changedGame && name === r.name && quota === r.botQuota && readyUp === (r.readyUp !== false)) return;
        r.readyUp = readyUp;
        r.name = name;
        r.botQuota = quota === undefined ? r.botQuota : quota;
        if (changedGame) for (const x of this.members.values()) if (x.id !== r.host) x.ready = false;
        this.logSettingsSoon();
        this.changed();
        break;
      }
      case 'access':
        if (!host) return;
        if (ACCESS.includes(m.access)) r.access = m.access;
        if (r.access === 'password' && m.password) {
          sha256Hex(r.code + '|' + String(m.password).slice(0, 64)).then((h) => { if (this.room === r) { r.passHash = h; this.logSettingsSoon(); this.changed(); } });
          return;
        }
        if (r.access === 'password' && !r.passHash) r.access = 'public';     // (no password set: open)
        if (r.access !== 'password') r.passHash = null;
        this.logSettingsSoon();
        this.changed();
        break;
      case 'kick': {
        if (!host) return;
        const target = this.members.get(String(m.member));
        if (!target || target.id === mem.id) return;
        r.banned.push(target.token);
        if (target.ip && target.ip !== mem.ip) r.banned.push('ip:' + target.ip);
        if (r.banned.length > MAX_BANNED) r.banned.splice(0, r.banned.length - MAX_BANNED);
        if (target.ws) this.send(target.ws, { type: 'kicked' });
        this.drop(target, 'kicked');
        break;
      }
      case 'roster': {
        if (!host || !r.inGame || !Array.isArray(m.players)) return;
        const roster = m.players.slice(0, MAX_ROSTER).map(cleanRider).filter(Boolean);
        if (JSON.stringify(roster) === JSON.stringify(r.roster)) return;
        r.roster = roster;
        this.changed();
        break;
      }
      case 'results': {
        if (!host || !Array.isArray(m.rows) || !r.games) return;
        const now = Date.now();
        if (r.resultsAt && now - r.resultsAt < 5000) return;
        r.resultsAt = now;
        const rows = m.rows.slice(0, MAX_ROSTER).map((x) => (x && typeof x === 'object' ? {
          name: cleanName(x.name, 16) || '?', kills: int(x.kills, 0, 9999) || 0, deaths: int(x.deaths, 0, 9999) || 0, win: !!x.win,
        } : null)).filter(Boolean);
        const secs = Math.min(int(m.secs, 0, 24 * 3600) || 0, Math.round((now - (r.started || now)) / 1000));
        this.broadcast({ type: 'results', rows, secs, mode: r.game.mode, arena: r.game.arena });
        break;
      }
      case 'start':
        if (host) this.start(mem);
        break;
      case 'ended':
        if (host) this.ended();
        break;
      case 'leave':
        this.drop(mem, 'left');
        break;
      default:
        break;
    }
  }

  passFailures(key, add) {
    return this.passFails.count(key, !!add);
  }

  async hello(conn, m) {
    if (conn.helloing) return;
    conn.helloing = true;
    try {
      await this.helloNow(conn, m);
    } finally {
      conn.helloing = false;
    }
  }

  async helloNow(conn, m) {
    const r = this.room;
    if (!r) return;
    const token = String(m.token || '').slice(0, 64);
    if (!token || token.length < 12) return this.send(conn.ws, { type: 'error', reason: 'token' });
    if (r.banned.includes(token) || r.banned.includes('ip:' + conn.ip)) {
      this.send(conn.ws, { type: 'kicked' });
      return conn.ws.close(4003, 'kicked');
    }
    let mem = [...this.members.values()].find((x) => x.token === token);
    let arrived = false;
    if (!mem) {
      arrived = true;
      const first = !r.host;
      if (!first && r.passHash) {
        if (this.passFailures(conn.ip) >= PASS_FAILS_IP || this.passFailures('') >= PASS_FAILS_ROOM) {
          this.send(conn.ws, { type: 'error', reason: 'rate' });
          return conn.ws.close(4007, 'rate');
        }
        if ((await sha256Hex(r.code + '|' + String(m.password || '').slice(0, 64))) !== r.passHash) {
          this.passFailures(conn.ip, true);
          this.passFailures('', true);
          this.send(conn.ws, { type: 'error', reason: 'password' });
          return conn.ws.close(4001, 'password');
        }
      }
      if (!this.room || this.room !== r) return;    // (closed while the hash was worked out)
      if (this.humans() + 1 > MAX_PLAYERS) {
        this.send(conn.ws, { type: 'error', reason: 'full' });
        return conn.ws.close(4002, 'full');
      }
      let peer = 0;
      if (!first) {
        const used = new Set([...this.members.values()].map((x) => x.peer));
        for (let i = 0; i < MAX_PEER && (used.has(r.nextPeer) || r.nextPeer === 0); i++) r.nextPeer = (r.nextPeer % MAX_PEER) + 1;
        peer = r.nextPeer;
        r.nextPeer = (r.nextPeer % MAX_PEER) + 1;
      }
      mem = {
        id: randomId(), token, name: cleanName(m.name, 16) || 'Player', color: color(m.color) || '#ff8800', peer, ws: null,
        connected: false, ready: first, joined: Date.now(), playing: false, ip: conn.ip, rate: conn.rate, chat: [],
      };
      this.members.set(mem.id, mem);
      if (first) {
        r.host = mem.id;
        r.country = conn.country;
      }
    } else if (mem.ws && mem.ws !== conn.ws) {
      try {
        mem.ws.close(4000, 'replaced');
      } catch (e) {
        // (already gone)
      }
    }
    mem.ws = conn.ws;
    mem.connected = true;
    mem.heard = Date.now();
    conn.member = mem;
    conn.rate = mem.rate;
    this.waiting.delete(conn);
    clearTimeout(this.timers.grace[mem.id]);
    delete this.timers.grace[mem.id];
    if (!r.announced) {
      r.announced = true;
      this.log(`\u{1F195} **Room created:** ${plain(r.name)} by ${plain(mem.name)} (${ACCESS_NAMES[r.access]}): ${gameText(r.game)}`, undefined, true);
    }
    clearTimeout(this.timers.expire);
    this.startHeartbeat();
    this.send(conn.ws, { type: 'welcome', you: mem.id, peer: mem.peer, room: this.view() });
    if (arrived && this.members.size > 1) {
      this.notice(mem.name + ' joined');
      this.broadcast({ type: 'joined', member: mem.id, name: mem.name });
    }
    if (arrived && r.inGame) this.dropIn(mem);
    else if (!arrived && r.inGame && mem.playing) this.send(conn.ws, this.startMessage(true));
    this.changed();
  }

  // ---- the game's datagrams ---------------------------------------------------------------------
  packet(conn, data) {
    const mem = conn.member;
    const r = this.room;
    if (!mem || !r || !this.live(conn)) return;
    mem.heard = Date.now();
    if (!r.inGame) return;
    const bytes = new Uint8Array(data);
    const host = mem.id === r.host;
    if (!host && !mem.playing) return;
    if (bytes.length < 2 || bytes.length > MAX_PACKET + 1) return;
    if (!this.allow(conn, 'packet')) return;
    let to;
    if (host) {
      to = [...this.members.values()].find((x) => x.peer === bytes[0] && x.id !== r.host && x.playing);
      bytes[0] = 0;
    } else {
      if (bytes[0] !== 0) return;                   // (members talk to the host only)
      to = this.members.get(r.host);
      bytes[0] = mem.peer;
    }
    if (!to || !to.connected || !to.ws) return;
    try {
      to.ws.send(bytes);
    } catch (e) {
      // (gone)
    }
  }

  // ---- leaving ----------------------------------------------------------------------------------
  onClose(conn) {
    const mem = conn.member;
    if (!mem || mem.ws !== conn.ws || !this.room) return;
    mem.connected = false;
    mem.ws = null;
    const grace = mem.id === this.room.host && this.room.inGame ? HOST_GRACE_MS : GRACE_MS;
    this.timers.grace[mem.id] = setTimeout(() => {
      delete this.timers.grace[mem.id];
      if (!mem.connected && this.members.get(mem.id) === mem) this.drop(mem, 'gone');
    }, grace);
    this.changed();
  }

  drop(mem, why) {
    const r = this.room;
    if (!r || this.members.get(mem.id) !== mem) return;
    this.members.delete(mem.id);
    clearTimeout(this.timers.grace[mem.id]);
    delete this.timers.grace[mem.id];
    if (mem.ws) {
      try {
        mem.ws.close(4000, why);
      } catch (e) {
        // (gone)
      }
    }
    mem.ws = null;
    mem.connected = false;
    if (!this.members.size) return this.close(r.host === mem.id ? 'host-left' : 'empty');
    if (r.host === mem.id) return this.handOff(mem, why);
    this.notice(mem.name + (why === 'kicked' ? ' was asked to leave' : ' left'));
    this.broadcast({ type: 'left', member: mem.id, name: mem.name });
    this.changed();
  }

  // The host left: the member who came next is the host, peer 0. A game under way ends: its
  // server was the old host's page.
  handOff(old, why) {
    const r = this.room;
    const rest = [...this.members.values()].sort((a, b) => (b.connected - a.connected) || a.joined - b.joined);
    const next = rest[0];
    r.host = next.id;
    next.peer = 0;
    next.ready = true;
    if (r.inGame) this.ended();
    const left = why === 'kicked' ? ' was asked to leave' : ' left';
    this.notice(`${old.name}${left}. ${next.name} is the host now.`);
    this.broadcast({ type: 'left', member: old.id, name: old.name });
    this.broadcast({ type: 'host', member: next.id, name: next.name, from: old.id });
    this.log(`\u{1F451} ${plain(next.name)} is the host of ${plain(r.name)} now (${plain(old.name)}${left})`, { silent: true });
    this.changed();
  }

  dropIn(mem) {
    const r = this.room;
    if (!r.inGame || mem.playing) return;
    mem.playing = true;
    this.log(`\u{2795} ${plain(mem.name)} joined the game in ${plain(r.name)}`, { silent: true });
    if (mem.ws) this.send(mem.ws, this.startMessage(true));
  }

  startMessage(dropin) {
    const r = this.room;
    const playing = this.players().filter((m) => m.playing);
    return { type: 'start', game: r.game, botQuota: r.botQuota, players: playing.map((m) => ({ id: m.id, name: m.name, peer: m.peer })), dropin: !!dropin };
  }

  expireSoon() {
    clearTimeout(this.timers.expire);
    this.timers.expire = setTimeout(() => this.close('empty'), EMPTY_MS);
  }

  close(reason) {
    const r = this.room;
    if (!r) return;
    if (r.announced) {
      const played = r.games ? ', ' + r.games + (r.games === 1 ? ' game' : ' games') + ' played' : '';
      const why = { 'host-left': 'the host left', empty: 'nobody left in it', silent: 'nobody heard from' }[reason] || reason;
      this.log(`\u{1F6AA} **Room closed:** ${plain(r.name)} (${why}; open ${lasted(Date.now() - r.created)}${played})`, undefined, true);
    }
    for (const mem of this.members.values()) {
      if (!mem.ws) continue;
      this.send(mem.ws, { type: 'bye', reason });
      try {
        mem.ws.close(4000, reason);
      } catch (e) {
        // (gone)
      }
    }
    this.members.clear();
    for (const t of Object.values(this.timers.grace)) clearTimeout(t);
    this.timers.grace = {};
    clearTimeout(this.timers.expire);
    clearTimeout(this.timers.settingsLog);
    clearTimeout(this.timers.tellLater);
    clearInterval(this.timers.heartbeat);
    clearInterval(this.timers.sweep);
    this.timers.heartbeat = this.timers.sweep = null;
    this.tellLobby(true);
    this.room = null;
  }

  // ---- the master server's list -------------------------------------------------------------------
  startHeartbeat() {
    if (this.timers.heartbeat) return;
    this.timers.heartbeat = setInterval(() => this.tellLobby(), HEARTBEAT_MS);
    this.timers.sweep = setInterval(() => this.sweep(), SWEEP_MS);
  }

  sweep() {
    if (!this.room) return;
    const now = Date.now();
    for (const mem of [...this.members.values()]) {
      const quiet = mem.id === this.room.host && this.room.inGame ? HOST_SILENT_MS : SILENT_MS;
      if (!mem.connected || !mem.ws || now - (mem.heard || mem.joined) < quiet) continue;
      const ws = mem.ws;
      try {
        ws.close(4004, 'silent');
      } catch (e) {
        // (already gone)
      }
      this.onClose({ member: mem, ws });
      if (!this.room) return;
    }
  }

  tellLobby(closed) {
    const r = this.room;
    if (!r) return;
    const now = Date.now();
    if (!closed && this.lastTold && now - this.lastTold < 1000) {
      if (!this.timers.tellLater) this.timers.tellLater = setTimeout(() => { this.timers.tellLater = null; this.tellLobby(); }, 1000);
      return;
    }
    this.lastTold = now;
    const host = this.members.get(r.host);
    const listed = !closed && r.access !== 'invite' && host && host.connected;
    const entry = listed ? {
      code: r.code, name: r.name, hostName: host.name, access: r.access, game: r.game,
      players: this.humans(), bots: r.botQuota, maxPlayers: MAX_PLAYERS, inGame: r.inGame,
      slots: this.slots().map(({ k, n, c, t }) => ({ k, n, c, t })),
      country: r.country || null, hostRtt: host.rtt || 0, created: r.created,
    } : { code: r.code, closed: true };
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
    this.ctx.waitUntil(lobby.update(entry).catch(() => {}));
  }

  logSettingsSoon() {
    clearTimeout(this.timers.settingsLog);
    this.timers.settingsLog = setTimeout(() => {
      const r = this.room;
      if (!r || !r.announced) return;
      const said = JSON.stringify([r.name, r.access, r.game, r.botQuota]);
      if (said === r.loggedSettings) return;
      r.loggedSettings = said;
      this.log(`\u{2699}\u{FE0F} **Settings updated** in ${plain(r.name)} (${ACCESS_NAMES[r.access]}): ${gameText(r.game)}${r.botQuota ? `, ${r.botQuota} bots` : ''}`);
    }, SETTINGS_LOG_MS);
  }

  // ---- the game ---------------------------------------------------------------------------------
  // The host starts once everyone else is ready. The host's page starts hosting; the others' join
  // it through this room.
  start(hostMem) {
    const r = this.room;
    if (r.inGame) return this.send(hostMem.ws, { type: 'error', reason: 'in game' });
    const players = this.players().filter((m) => m.connected);
    if (r.readyUp !== false && players.some((m) => m.id !== r.host && !m.ready)) return this.send(hostMem.ws, { type: 'error', reason: 'not ready' });
    for (const m of this.members.values()) m.playing = m.connected;
    r.inGame = true;
    r.roster = [];
    r.games++;
    r.started = Date.now();
    clearTimeout(this.timers.settingsLog);
    this.log(`\u{25B6}\u{FE0F} **Game started** in ${plain(r.name)}: ${players.length} ${players.length === 1 ? 'player' : 'players'} (${players.map((m) => plain(m.name)).join(', ')})${r.botQuota ? ` + ${r.botQuota} bots` : ''}, ${gameText(r.game)}`);
    this.broadcast(this.startMessage(false));
    this.changed();
  }

  ended() {
    const r = this.room;
    if (!r.inGame) return;
    r.inGame = false;
    r.roster = [];
    for (const m of this.members.values()) {
      m.playing = false;
      if (m.id !== r.host) m.ready = false;
    }
    this.changed();
  }
}
