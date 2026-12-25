// The master server: every listed room (public, or with a password; invite-only rooms are never
// listed), one Durable Object for everyone (as ShareDoom's). Rooms tell it about themselves when
// they change and every 15 s; a room not heard from for a while is asked whether it is still
// there, and one silent for longer is gone. The list is kept in storage too, so it survives a
// restart (written at most once a minute per room). It also counts rooms made per address (and
// per IPv6 /48), so that nobody can make thousands, and keeps at most MAX_ROOMS.
//
//   GET /lobbies[?q=text]   {rooms: [{code, name, hostName, access, game: {mode, arena, arenaName,
//                           size, time, score}, players (people), bots, maxPlayers, inGame,
//                           slots: [{k: 'h'|'b'|'e', n, c, t}], country, hostRtt, created}]}
// slots: one per place in the game, for the list's cycle icons: k human, bot or empty; n the
// name; c the cycle's colour and t its team's ("#rrggbb", or ""). q filters on the server: every
// word must appear in the room's name, the host's name, its mode or its arena. At most LIST_MAX
// rooms, oldest first.

import { DurableObject } from 'cloudflare:workers';
import { json } from './http.js';
import { Limiter, prefix48, searchRooms } from './guard.js';

const STALE_MS = 45000;          // (rooms report every 15 s)
const CHECK_MS = 20000;          // a room not heard from for this long is asked if it is there
const MAKE_WINDOW_MS = 10 * 60000;
const MAKE_MAX = 12;             // rooms one address (IPv4, or IPv6 /64) may make in that window
const MAKE_MAX_48 = 36;          // and one IPv6 /48
const MAX_ROOMS = 1000;          // rooms the list keeps (more are not listed)
const LIST_MAX = 200;            // rooms one reply gives
const STORE_MS = 60000;          // a listed room is written to storage at most this often
const CACHE_MS = 1000;           // the Worker keeps the list this long (one Lobby for everyone)

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = new Map();
    this.made = new Limiter(MAKE_WINDOW_MS, 20000);   // address -> times
    ctx.blockConcurrencyWhile(async () => {
      for (const [code, r] of await ctx.storage.list()) this.rooms.set(code, r);
    });
  }

  async update(entry) {
    if (!entry || !entry.code) return;
    if (entry.closed) {
      this.rooms.delete(entry.code);
      await this.ctx.storage.delete(entry.code);
    } else {
      const was = this.rooms.get(entry.code);
      if (!was && this.rooms.size >= MAX_ROOMS) return;
      const now = Date.now();
      const r = Object.assign({}, entry, { seen: now, stored: was ? was.stored : 0 });
      this.rooms.set(entry.code, r);
      // (storage is only for a restart, and rooms report every 15 s: no write for each change)
      if (now - r.stored >= STORE_MS) {
        r.stored = now;
        await this.ctx.storage.put(entry.code, r);
      }
    }
  }

  // May this address make another room?
  async allowMake(ip) {
    const wide = prefix48(ip);
    if (this.made.count(ip) >= MAKE_MAX || (wide && this.made.count(wide) >= MAKE_MAX_48)) return false;
    this.made.count(ip, true);
    if (wide) this.made.count(wide, true);
    return true;
  }

  async list() {
    const now = Date.now();
    const gone = [];
    const asked = [];
    for (const [code, r] of this.rooms) {
      if (now - r.seen > STALE_MS) gone.push(code);
      else if (now - r.seen > CHECK_MS && now - (r.asked || 0) > CHECK_MS) {
        r.asked = now;
        const stub = this.env.ROOM.get(this.env.ROOM.idFromName(code));
        asked.push(stub.info().then((info) => { if (!info || !info.exists) gone.push(code); }, () => {}));
      }
    }
    await Promise.all(asked);
    for (const code of gone) this.rooms.delete(code);
    if (gone.length) await this.ctx.storage.delete(gone);
    return [...this.rooms.values()].map(({ seen, asked, stored, ...r }) => r);
  }
}

// The whole list, kept by each Worker for CACHE_MS and searched here: a flood of GET /lobbies
// reaches the one Lobby at most once a second per Worker.
let cached = { t: 0, rooms: null, pending: null };

export async function handleLobbies(request, env) {
  const now = Date.now();
  if (!cached.rooms || now - cached.t > CACHE_MS) {
    if (!cached.pending) {
      const stub = env.LOBBY.get(env.LOBBY.idFromName('global'));
      cached.pending = stub.list().then((rooms) => { cached = { t: Date.now(), rooms, pending: null }; },
        (e) => { cached.pending = null; throw e; });
    }
    await cached.pending;
  }
  const q = (new URL(request.url).searchParams.get('q') || '').slice(0, 80);
  return json(env, request, { rooms: searchRooms(cached.rooms, q, LIST_MAX) });
}
