// Rate limits and caps shared by the Worker and its Durable Objects. No Workers imports here, so
// the tests can load this file in Node (test/unit.mjs).

// Hits per key in a sliding window, in memory. The map never grows past maxKeys: keys with no
// hit in the window go first, then the oldest keys.
export class Limiter {
  constructor(windowMs, maxKeys = 10000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.map = new Map();
  }

  // How many hits this key has in the window (with add: after one more).
  count(key, add = false, now = Date.now()) {
    const times = (this.map.get(key) || []).filter((t) => now - t < this.windowMs);
    if (add) times.push(now);
    this.map.delete(key);                       // (re-inserted: the map stays oldest first)
    if (times.length) this.map.set(key, times);
    this.prune(now);
    return times.length;
  }

  // One more hit, if the key has fewer than max in the window: true if allowed.
  hit(key, max, now = Date.now()) {
    if (this.count(key, false, now) >= max) return false;
    this.count(key, true, now);
    return true;
  }

  prune(now = Date.now()) {
    if (this.map.size <= this.maxKeys) return;
    for (const [k, v] of this.map) if (!v.some((t) => now - t < this.windowMs)) this.map.delete(k);
    for (const k of this.map.keys()) {
      if (this.map.size <= this.maxKeys) break;
      this.map.delete(k);
    }
  }
}

// An address key (http.js ipKey) widened to its IPv6 /48 (one site's allocation: a free tunnel
// gives anyone a /48, that is 65,536 /64s); null for IPv4.
export function prefix48(key) {
  const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4}):([0-9a-f]{1,4}):[0-9a-f]{1,4}::\/64$/.exec(String(key || ''));
  return m ? `${m[1]}:${m[2]}:${m[3]}::/48` : null;
}

// The master server's list as a page asks for it: every word of q in the room's name, host, mode
// or arena; oldest first; at most max rooms.
export function searchRooms(rooms, q, max) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const hay = (r) => [r.name, r.hostName, r.game && r.game.mode, r.game && r.game.arenaName].join(' ').toLowerCase();
  return rooms.filter((r) => !words.length || words.every((w) => hay(r).includes(w)))
    .sort((a, b) => a.created - b.created).slice(0, max);
}
