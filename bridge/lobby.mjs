// Local-game lobbies: the relay introduces players on the same network, and
// nothing more. A player who hosts gets a four-letter room code; players whose
// public address matches see that lobby listed; a join opens a WebRTC link
// between the two pages, whose offer, answer and ICE candidates pass through
// here. The game itself then runs over that direct link (web/page/lan.js), on
// the local network -- no game traffic ever comes through the relay.
//
// The protocol is JSON text frames on wss://<relay>/lobby, admitted like the
// relay itself (token or Origin allowlist, relay.mjs).
//
//   page -> relay                         relay -> page
//   {t:'host', name}                      {t:'hosted', code}
//   {t:'list'}                            {t:'lobbies', list:[{code, name, players}]}
//   {t:'join', code}                      {t:'joined', code, name}   (to the joiner)
//                                         {t:'peer', id}             (to the host)
//   {t:'signal', to, data}                {t:'signal', from, data}   (to = peer id, or 'host')
//   {t:'players', n}                      {t:'gone', id}             (a peer left; to the host)
//                                         {t:'closed'}               (the host left; to joiners)
//                                         {t:'error', msg}
//
// "Same network" is the public address the relay sees: the same IPv4 address,
// or the same /64 for IPv6. A room code joins from anywhere, but the link is
// direct and has no STUN or TURN server, so it only connects on one network.
import crypto from 'node:crypto';
import { bucket } from './limits.mjs';

export const LOBBY_LIMITS = Object.freeze({
  lobbies: 500,          // open lobbies in total
  lobbiesPerNetwork: 8,
  peersPerLobby: 15,
  messageBytes: 16 * 1024,
  messagesPerSecond: 40, // signalling is bursty (ICE candidates), but small
  messageBurst: 120,
  nameChars: 32,
  // Joins one network may try: a burst, then this many a minute.
  // A code is four of 24 letters, so guessing one blind takes ~10,000 tries.
  joinTriesPerMinute: 10,
  joinTryBurst: 10,
});

// The public address -> the network it stands for.
export function networkOf(ip) {
  let a = String(ip || '').trim().toLowerCase();
  if (a.startsWith('::ffff:')) a = a.slice(7);
  if (a.includes(':')) {
    // expand :: enough to take the first four groups
    const [head, tail = ''] = a.split('::');
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    const groups = h.concat(Array(Math.max(0, 8 - h.length - t.length)).fill('0'), t);
    return 'v6:' + groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':');
  }
  return 'v4:' + a;
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
const cleanName = (s, n) => String(s || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, n);

// Room codes come from the crypto generator: Math.random can be predicted from
// the codes it has already handed out.
const cryptoRandom = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;

export function createLobby({ limits = {}, log = () => {}, random = cryptoRandom } = {}) {
  const L = { ...LOBBY_LIMITS, ...limits };
  const joinTries = new Map(); // network -> bucket of wrong-code tries
  const tryJoin = (net) => {
    if (joinTries.size > 10_000) joinTries.clear(); // bounded memory; a reset only forgives
    if (!joinTries.has(net)) joinTries.set(net, bucket(L.joinTriesPerMinute / 60, L.joinTryBurst));
    return joinTries.get(net).take(1);
  };
  const lobbies = new Map();   // code -> { code, name, host, net, players, peers: Map(id -> ws) }
  let nextPeer = 1;

  const send = (ws, msg) => { try { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); } catch (e) { /* gone */ } };
  const newCode = () => {
    for (let i = 0; i < 1000; i++) {
      let c = '';
      for (let k = 0; k < 4; k++) c += CODE_LETTERS[Math.floor(random() * CODE_LETTERS.length)];
      if (!lobbies.has(c)) return c;
    }
    return null;
  };
  const closeLobby = (lobby, why) => {
    if (!lobbies.has(lobby.code)) return;
    lobbies.delete(lobby.code);
    for (const peer of lobby.peers.values()) { send(peer, { t: 'closed' }); peer.lobby = null; }
    log('lobby ' + lobby.code + ' closed (' + why + ')');
  };

  // One page's lobby connection.
  const connect = (ws, ip) => {
    const net = networkOf(ip);
    const rate = bucket(L.messagesPerSecond, L.messageBurst);
    ws.hosting = null;   // the lobby this page hosts
    ws.lobby = null;     // the lobby this page joined
    ws.peerId = null;

    ws.on('message', (data, isBinary) => {
      if (isBinary || data.length > L.messageBytes || !rate.take(1)) return;
      let m;
      try { m = JSON.parse(String(data)); } catch (e) { return; }
      if (!m || typeof m.t !== 'string') return;

      if (m.t === 'host') {
        if (ws.hosting || ws.lobby) return send(ws, { t: 'error', msg: 'already in a lobby' });
        if (lobbies.size >= L.lobbies) return send(ws, { t: 'error', msg: 'the lobby server is full' });
        let mine = 0;
        for (const l of lobbies.values()) if (l.net === net) mine++;
        if (mine >= L.lobbiesPerNetwork) return send(ws, { t: 'error', msg: 'too many games on this network' });
        const code = newCode();
        if (!code) return send(ws, { t: 'error', msg: 'the lobby server is full' });
        const lobby = { code, name: cleanName(m.name, L.nameChars) || 'Game ' + code, host: ws, net, players: 1, peers: new Map() };
        lobbies.set(code, lobby);
        ws.hosting = lobby;
        log('lobby ' + code + ' opened');
        return send(ws, { t: 'hosted', code });
      }
      if (m.t === 'list') {
        const list = [];
        for (const l of lobbies.values()) if (l.net === net) list.push({ code: l.code, name: l.name, players: l.players });
        return send(ws, { t: 'lobbies', list });
      }
      if (m.t === 'join') {
        if (ws.hosting || ws.lobby) return send(ws, { t: 'error', msg: 'already in a lobby' });
        // Every try costs one, right or wrong: if only wrong ones did, an
        // empty bucket would still tell a right guess from a wrong one.
        if (!tryJoin(net)) return send(ws, { t: 'error', msg: 'too many tries, wait a minute' });
        const lobby = lobbies.get(String(m.code || '').toUpperCase());
        if (!lobby) return send(ws, { t: 'error', msg: 'no game with that code' });
        if (lobby.peers.size >= L.peersPerLobby) return send(ws, { t: 'error', msg: 'that game is full' });
        const id = 'p' + (nextPeer++).toString(36);
        ws.peerId = id;
        ws.lobby = lobby;
        lobby.peers.set(id, ws);
        send(ws, { t: 'joined', code: lobby.code, name: lobby.name });
        return send(lobby.host, { t: 'peer', id });
      }
      if (m.t === 'signal') {
        if (m.data === undefined) return;
        if (ws.hosting) {
          const peer = ws.hosting.peers.get(String(m.to));
          if (peer) send(peer, { t: 'signal', from: 'host', data: m.data });
        } else if (ws.lobby) {
          send(ws.lobby.host, { t: 'signal', from: ws.peerId, data: m.data });
        }
        return;
      }
      if (m.t === 'players' && ws.hosting) {
        const n = Math.floor(Number(m.n));
        if (n >= 0 && n <= 64) ws.hosting.players = n;
      }
    });

    ws.on('close', () => {
      if (ws.hosting) closeLobby(ws.hosting, 'host left');
      if (ws.lobby) {
        ws.lobby.peers.delete(ws.peerId);
        send(ws.lobby.host, { t: 'gone', id: ws.peerId });
      }
    });
  };

  return { connect, size: () => lobbies.size };
}
