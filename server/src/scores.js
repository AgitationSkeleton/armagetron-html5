// The score board: match results and kills/deaths, kept by the Scores Durable Object in its
// SQLite storage (as ShareDoom's deathmatch table), with its tokens and per-address limits.
//
//   POST /scores/start   {mode}                      -> {token}   a match starts
//   POST /scores         {token, name, mode, arena, kills, deaths, win, secs, online, bots}
//                        -> {ok, id}                              the match ended
//   GET  /scores?period=week|all[&mode=deathmatch|rounds]
//        -> {rows: [{name, wins, losses, kills, deaths, kdr, games}]}   per player, by wins, then KDR
//   GET  /scores/recent  -> {rows: [{name, mode, arena, kills, deaths, win, secs, online, t}]}
//   GET  /scores/admin?name=                         (Authorization: Bearer SCORES_ADMIN)
//   POST /scores/admin/remove {id} | {name} | {all: true}
//
// Checks: allowed Origin (POST); per address at most START_MAX starts and SUBMIT_MAX results in
// WINDOW_MS; the token is ours (HMAC with a key kept in storage), used once, at most a day old,
// and the match may not be longer than the time since it was made (plus SLACK_S); a match lasts
// at least MIN_SECS; at most one kill and one death a second. One name plays one match at a time:
// a result whose match would overlap that name's last one (by more than OVERLAP_S) is refused,
// and a name records at most NAME_MAX results an hour. The name must pass the name rules
// (names.js) or the result is refused. Each accepted result goes to the owner's log (silent).
// The lists are kept in memory until the next result or removal (LIST_MS at most), so a flood of
// GETs does not run the board's query each time.

import { DurableObject } from 'cloudflare:workers';
import { json, clientIp, ipKey, cleanName, allowedOrigin, readBody } from './http.js';
import { discord, plain } from './discord.js';
import { nameOk } from './names.js';
import { ARENAS } from './room.js';
import { Limiter } from './guard.js';

const TOKEN_MS = 24 * 3600 * 1000;
const WEEK_MS = 7 * 24 * 3600 * 1000;
const SLACK_S = 10;
const MIN_SECS = 10;
const WINDOW_MS = 10 * 60000;
const START_MAX = 120;
const SUBMIT_MAX = 40;
const KEEP_ROWS = 100000;
const OVERLAP_S = 5;
const NAME_MAX = 30;
const LIST_MS = 30000;
const IGNORE_MS = 20 * 24 * 3600 * 1000;   // a refused name's address, first offence
const MODES = ['deathmatch', 'rounds'];

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const bad = (error, status = 400) => ({ status, data: { error } });

export class Scores extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS matches (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, mode TEXT,
      arena TEXT, kills INTEGER, deaths INTEGER, win INTEGER, secs INTEGER, online INTEGER, bots INTEGER, t INTEGER)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS matches_name ON matches (name, t)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS matches_t ON matches (t)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (nonce TEXT PRIMARY KEY, t INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    // IGNORED ADDRESSES: a name the name rules refuse (names.js) puts its address
    // here for IGNORE_MS, first offence; until then its starts and results are refused.
    this.sql.exec('CREATE TABLE IF NOT EXISTS ignored (ip TEXT PRIMARY KEY, until INTEGER)');
    this.hits = new Limiter(WINDOW_MS, 20000);
    this.lists = new Map();         // query -> {t, data}
  }

  ignoredIp(ip) {
    this.sql.exec('DELETE FROM ignored WHERE until < ?', Date.now());
    return [...this.sql.exec('SELECT until FROM ignored WHERE ip = ?', String(ip))].length > 0;
  }
  ignoreIp(ip) {
    this.sql.exec('INSERT OR REPLACE INTO ignored (ip, until) VALUES (?, ?)', String(ip), Date.now() + IGNORE_MS);
    discord(this.env, this.ctx, `Name refused (score): its address is ignored for ${IGNORE_MS / 86400000} days`, { silent: true });
  }

  // The signing key: made once, kept in storage.
  async key() {
    if (this._key) return this._key;
    let row = [...this.sql.exec("SELECT v FROM meta WHERE k = 'key'")][0];
    if (!row) {
      const v = hex(crypto.getRandomValues(new Uint8Array(32)));
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('key', ?)", v);
      row = { v };
    }
    const bytes = new Uint8Array(row.v.match(/../g).map((h) => parseInt(h, 16)));
    this._key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return this._key;
  }

  async sign(text) {
    return hex(await crypto.subtle.sign('HMAC', await this.key(), new TextEncoder().encode(text))).slice(0, 32);
  }

  // At most max of this kind per address in WINDOW_MS.
  limited(kind, ip, max) {
    return !this.hits.hit(kind + '|' + ip, max);
  }

  async scoreStart(ip, body) {
    if (this.ignoredIp(ip)) return bad('not recorded', 403);
    if (this.limited('start', ip, START_MAX)) return bad('slow down', 429);
    const mode = String(body && body.mode || '');
    if (!MODES.includes(mode)) return bad('mode');
    const t = Date.now(), nonce = hex(crypto.getRandomValues(new Uint8Array(9)));
    return { status: 200, data: { token: `${t}.${nonce}.${await this.sign(`m.${t}.${nonce}.${mode}`)}` } };
  }

  async useToken(token, mode) {
    const m = /^(\d{10,16})\.([0-9a-f]{18})\.([0-9a-f]{32})$/.exec(String(token || ''));
    if (!m || (await this.sign(`m.${m[1]}.${m[2]}.${mode}`)) !== m[3]) return { error: 'token' };
    const now = Date.now(), issued = Number(m[1]);
    if (now - issued > TOKEN_MS || issued > now + 5000) return { error: 'token expired' };
    if ([...this.sql.exec('SELECT nonce FROM used WHERE nonce = ?', m[2])].length) return { error: 'token used' };
    return { nonce: m[2], elapsed: (now - issued) / 1000 };
  }

  async scoreSubmit(ip, b) {
    if (this.ignoredIp(ip)) return bad('not recorded', 403);
    if (this.limited('score', ip, SUBMIT_MAX)) return bad('slow down', 429);
    if (!b || typeof b !== 'object') return bad('bad request');
    const mode = MODES.includes(b.mode) ? b.mode : null;
    if (!mode) return bad('mode');
    const arena = Object.hasOwn(ARENAS, b.arena) ? b.arena : null;
    if (!arena) return bad('arena');
    const name = cleanName(b.name, 16);
    if (!name || String(b.name).length > 40) return bad('name');
    if (!intIn(b.kills, 0, 9999) || !intIn(b.deaths, 0, 9999) || !intIn(b.secs, MIN_SECS, 24 * 3600)
     || !intIn(b.bots, 0, 16) || typeof b.win !== 'boolean') return bad('values');
    if (b.kills > b.secs || b.deaths > b.secs) return bad('values');
    const tk = await this.useToken(b.token, mode);
    if (tk.error) return bad(tk.error, 403);
    if (b.secs > tk.elapsed + SLACK_S) return bad('time');
    if (!nameOk(this.env, name)) { this.ignoreIp(ip); return bad('name'); }
    const now = Date.now();
    const last = [...this.sql.exec('SELECT t FROM matches WHERE name = ? ORDER BY t DESC LIMIT 1', name)][0];
    if (last && now - b.secs * 1000 < last.t - OVERLAP_S * 1000) return bad('overlap');
    if ([...this.sql.exec('SELECT COUNT(*) AS n FROM matches WHERE name = ? AND t > ?', name, now - 3600000)][0].n >= NAME_MAX) return bad('slow down', 429);
    // (the token's nonce is taken first: a second use of it, even one racing this, writes nothing)
    if (!this.sql.exec('INSERT OR IGNORE INTO used (nonce, t) VALUES (?, ?)', tk.nonce, now).rowsWritten) return bad('token used', 403);
    this.sql.exec('DELETE FROM used WHERE t < ?', now - TOKEN_MS - 60000);
    this.sql.exec('INSERT INTO matches (name, mode, arena, kills, deaths, win, secs, online, bots, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      name, mode, arena, b.kills, b.deaths, b.win ? 1 : 0, b.secs, b.online ? 1 : 0, b.bots, now);
    const id = [...this.sql.exec('SELECT last_insert_rowid() AS id')][0].id;
    this.sql.exec('DELETE FROM matches WHERE id <= ?', id - KEEP_ROWS);
    this.lists.clear();
    discord(this.env, this.ctx, `${mode === 'rounds' ? 'Rounds' : 'Deathmatch'}: ${plain(name)} ${b.win ? 'won' : 'lost'} on ${ARENAS[arena]}, ${b.kills} kills, ${b.deaths} deaths${b.online ? ' (online)' : ' (bots)'}`, { silent: true });
    return { status: 200, data: { ok: true, id } };
  }

  // A list from memory if it is fresh, else made and kept.
  cachedList(key, make) {
    const hit = this.lists.get(key);
    if (hit && Date.now() - hit.t < LIST_MS) return hit.data;
    const data = make();
    this.lists.set(key, { t: Date.now(), data });
    return data;
  }

  scoreList(q) {
    const period = q.period === 'week' ? 'week' : 'all', mode0 = MODES.includes(q.mode) ? q.mode : null;
    return this.cachedList(`list|${period}|${mode0}`, () => this.scoreListNow({ period, mode: mode0 }));
  }

  scoreListNow(q) {
    const since = q.period === 'week' ? Date.now() - WEEK_MS : 0;
    const mode = MODES.includes(q.mode) ? q.mode : null;
    const rows = [...this.sql.exec(`SELECT name, SUM(win) AS wins, COUNT(*) - SUM(win) AS losses, SUM(kills) AS kills,
      SUM(deaths) AS deaths, COUNT(*) AS games FROM matches WHERE t >= ? ${mode ? 'AND mode = ?' : ''}
      GROUP BY name ORDER BY wins DESC, (CAST(SUM(kills) AS REAL) / MAX(1, SUM(deaths))) DESC LIMIT 100`,
      ...[since, mode].filter((v) => v !== null))]
      .map((r) => ({ ...r, kdr: Math.round((r.kills / Math.max(1, r.deaths)) * 100) / 100 }));
    return { status: 200, data: { period: since ? 'week' : 'all', mode, rows } };
  }

  scoreRecent() {
    return this.cachedList('recent', () => this.scoreRecentNow());
  }

  scoreRecentNow() {
    const rows = [...this.sql.exec('SELECT name, mode, arena, kills, deaths, win, secs, online, t FROM matches ORDER BY id DESC LIMIT 30')]
      .map((r) => ({ ...r, win: !!r.win, online: !!r.online }));
    return { status: 200, data: { rows } };
  }

  scoreAdmin(op, a) {
    if (op === 'list') {
      const rows = a.name
        ? [...this.sql.exec('SELECT * FROM matches WHERE name = ? ORDER BY t DESC LIMIT 500', String(a.name))]
        : [...this.sql.exec('SELECT * FROM matches ORDER BY t DESC LIMIT 500')];
      return { status: 200, data: { rows: rows.map((r) => ({ ...r })) } };
    }
    // (tests only, with the SCORES_TEST var: move an entry back in time, for the weekly list)
    if (op === 'backdate' && this.env.SCORES_TEST === '1') {
      this.sql.exec('UPDATE matches SET t = t - ? WHERE id = ?', Number(a.days) * 24 * 3600 * 1000 || 0, Number(a.id));
      this.lists.clear();
      return { status: 200, data: { ok: true } };
    }
    if (op !== 'remove') return bad('op', 404);
    let removed = 0;
    if (a.id != null) removed = this.sql.exec('DELETE FROM matches WHERE id = ?', Number(a.id)).rowsWritten || 0;
    else if (a.name) removed = this.sql.exec('DELETE FROM matches WHERE name = ?', String(a.name)).rowsWritten || 0;
    else if (a.all === true) removed = this.sql.exec('DELETE FROM matches').rowsWritten || 0;
    else return bad('what');
    this.lists.clear();
    return { status: 200, data: { removed } };
  }
}

async function adminOk(env, request) {
  const want = env.SCORES_ADMIN;
  const got = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!want || !got) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(got)), crypto.subtle.digest('SHA-256', enc.encode(want))]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export async function handleScores(request, env, url) {
  const stub = env.SCORES.get(env.SCORES.idFromName('global'));
  const p = url.pathname;
  if (p === '/scores/admin' || p === '/scores/admin/remove' || p === '/scores/admin/backdate') {
    if (!(await adminOk(env, request))) return json(env, request, { error: 'forbidden' }, 403);
    if (p === '/scores/admin' && request.method === 'GET') {
      const r = await stub.scoreAdmin('list', Object.fromEntries(url.searchParams));
      return json(env, request, r.data, r.status);
    }
    if (request.method !== 'POST') return json(env, request, { error: 'method' }, 405);
    const text = await readBody(request, 2000);
    if (text === null) return json(env, request, { error: 'too big' }, 413);
    let body;
    try { body = JSON.parse(text); } catch (e) { return json(env, request, { error: 'bad json' }, 400); }
    if (!body || typeof body !== 'object') return json(env, request, { error: 'bad json' }, 400);
    const r = await stub.scoreAdmin(p.endsWith('/backdate') ? 'backdate' : 'remove', body || {});
    return json(env, request, r.data, r.status);
  }
  if (request.method === 'GET' && p === '/scores') {
    const r = await stub.scoreList(Object.fromEntries(url.searchParams));
    return json(env, request, r.data, r.status);
  }
  if (request.method === 'GET' && p === '/scores/recent') {
    const r = await stub.scoreRecent();
    return json(env, request, r.data, r.status);
  }
  if (request.method !== 'POST') return json(env, request, { error: 'method' }, 405);
  if (!allowedOrigin(env, request.headers.get('Origin'))) return json(env, request, { error: 'origin' }, 403);
  const text = await readBody(request, 2000);
  if (text === null) return json(env, request, { error: 'too big' }, 413);
  let body;
  try { body = JSON.parse(text); } catch (e) { return json(env, request, { error: 'bad json' }, 400); }
  const ip = ipKey(clientIp(request));
  const r = p === '/scores/start' ? await stub.scoreStart(ip, body) : p === '/scores' ? await stub.scoreSubmit(ip, body) : { status: 404, data: { error: 'not found' } };
  return json(env, request, r.data, r.status);
}
