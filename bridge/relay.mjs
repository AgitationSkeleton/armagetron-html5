// A WebSocket-to-UDP relay for the browser build of Armagetron Advanced.
//
// WHY THIS EXISTS. The game speaks UDP and nothing else; a browser page can
// never open a UDP socket. Every browser transport requires the far end to
// perform a handshake it understands, and a 2003 game server understands
// none of them. So the datagrams have to be carried by something outside the
// page. That is this.
//
// WHO MAY CONNECT. Bound to loopback (the default) it trusts whoever can reach
// it, because only this machine can. Bound anywhere else it is a door into UDP
// 4533-4599 -- a reflector anyone could aim at community game servers -- so it
// REFUSES TO START unless it has at least one way to tell who is asking:
//
//   * a token, carried as the URL path (wss://relay/<token>): whoever holds the
//     link may connect, from anywhere;
//   * an Origin allowlist (M-C): a browser on one of the listed pages may
//     connect to wss://relay/ with no token at all. That is what lets the
//     published page go online for every visitor.
//
// Either way, every connection is held to limits.mjs: connections per client
// IP and in total, sockets per connection, datagrams and bytes per second, and
// new destinations per minute. TLS is not done here: a deployment terminates
// it in front (Fly's proxy does).
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { encode, decode, TYPE } from './frame.mjs';
import { createLobby, networkOf } from './lobby.mjs';
import { checkDestination } from './policy.mjs';
import { DEFAULT_LIMITS, bucket, destinationWindow, ipCounter, logLimiter, originAllowed, parseOrigins } from './limits.mjs';
import { DEFAULT_RESOURCE_HOSTS, fetchResource } from './resource.mjs';

// A TESTING AID AND NOTHING ELSE, see `drop` below.
export function startRelay({
  port = 8010, allowPrivate = false, drop = 0, log = () => {},
  host = '127.0.0.1',
  // The shared secret a public relay demands, carried as the URL PATH:
  // wss://relay.example/<token>. A path rather than a query string because the
  // page reads its own ?bridge= value with URLSearchParams, and an '&' inside a
  // query-string token would silently split it. No client change is needed.
  token = null,
  // Pages whose visitors may connect WITHOUT the token, e.g.
  // ['https://escapedcat.github.io']. See originAllowed() for the ':*' form.
  origins = null,
  // Overrides for DEFAULT_LIMITS (limits.mjs), mainly so a test can make a
  // limit small enough to hit.
  limits = {},
  // The request header that carries the real client address when the relay
  // sits behind a proxy ('fly-client-ip' on Fly). Without it every client would
  // share the proxy's address and the per-IP limit would be one global limit.
  // Only ever set this behind a proxy that overwrites the header: a client
  // talking to the relay directly could otherwise claim any address it liked.
  clientIpHeader = null,
  // Hosts the /resource route may fetch from (resource.mjs). Replaces the
  // default when given; tests list their local upstream as 'host:port'.
  resourceHosts = DEFAULT_RESOURCE_HOSTS,
  // ABUSE CONTROLS. Every web player reaches game servers from this relay's
  // one address, so a server can't tell them apart and an IP ban there hits
  // all of them; the relay sees each player's real address and can do better.
  // blockedClients: players' real addresses refused outright (they are
  // personal data, so set them as a secret, not in fly.toml).
  // blockedServers: game servers whose owners asked not to receive web
  // players, as 'ip' (every port) or 'ip:port'; nothing is sent to them.
  blockedClients = [],
  blockedServers = [],
  // Armagetron_HTML5: 'host:port=ip' entries. A datagram for exactly that
  // name and port goes to that ip (same port) instead of what the name
  // resolves to, bypassing the private-address refusal for that one
  // destination only. For a relay on the same machine or LAN as the server
  // it advertises, where the public name would need hairpin NAT.
  localAliases = [],
  // ONLY these game servers ('host:port' or 'ip:port'), when the list is not
  // empty. A public relay should name its own server(s) here: every player
  // reaches a server from the relay's one address, so a ban of that address
  // by any server it carries would lock out everyone who uses the relay.
  allowServers = [],
  // Injectable ONLY so a test can count resolutions. That count is the only
  // way to observe from outside that a destination the policy REFUSED is not
  // left behind in the cache below; the default is real DNS and the relay
  // never resolves any other way.
  lookup = (host) => dns.lookup(host, { family: 4 }).then((r) => r.address),
} = {}) {
  // Lines a client can cause go through `say`, which is rate limited (limits.mjs
  // logLimiter); `log` itself is kept for start-up and settings lines.
  const say = logLimiter(log);
  // The key the per-client limits count by: the address for IPv4, the /64 for
  // IPv6 (one home connection has 2^64 IPv6 addresses to rotate through).
  const clientKey = (ip) => networkOf(ip);
  // 'host:port=ip' -> Map('host:port' -> 'ip'). A malformed entry is ignored.
  const aliases = new Map();
  for (const entry of localAliases) {
    const m = /^([A-Za-z0-9.-]+:\d{1,5})=(\d{1,3}(?:\.\d{1,3}){3})$/.exec(String(entry).trim());
    if (m) aliases.set(m[1].toLowerCase(), m[2]);
    else log('ignoring local alias ' + JSON.stringify(entry) + ' (want host:port=ip)');
  }

  // THE LOSS OPTION. `drop` is the fraction of DATA frames to throw away, in
  // both directions, and it exists so a gate can ask what the game does when
  // datagrams go missing -- the question WebSocket makes interesting, because
  // WebSocket is TCP and a lost segment stalls everything queued behind it.
  //
  // It deliberately does NOT touch BIND/BOUND/CLOSE/ERROR. Those are the
  // relay's own control channel, not the network path being modelled; a
  // client that cannot bind is a broken relay rather than a lossy link, and
  // measuring that would answer a different question.
  let dropped = 0;
  const lose = () => {
    if (!(drop > 0) || Math.random() >= drop) return false;
    ++dropped;
    // Logged in batches: a live round is hundreds of datagrams a second and a
    // line each would bury the bind lines a gate reads. The count is the far
    // end's half of "loss actually happened" -- nothing inside the page can
    // see a datagram that never arrived, so without this the loss gate would
    // pass identically against a clean relay.
    if (dropped % 25 === 0) say('discarded ' + dropped + ' datagrams so far (--drop ' + drop + ')');
    return true;
  };
  const loopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';
  const allowlist = Array.isArray(origins) && origins.length ? origins.slice() : null;
  if (!loopback && !token && !allowlist) {
    throw new Error('refusing to listen on ' + host + ' without a token or an origin ' +
                    'allowlist: a public relay that admits anyone is an open UDP ' +
                    'reflector into game servers');
  }
  const L = { ...DEFAULT_LIMITS, ...limits };
  const allowed = [];
  for (const entry of allowServers) {
    const m = /^([A-Za-z0-9.-]+):(\d{1,5})$/.exec(String(entry).trim());
    if (m) allowed.push({ host: m[1].toLowerCase(), port: Number(m[2]) });
    else log('ignoring allowed server ' + JSON.stringify(entry) + ' (want host:port)');
  }
  // Each allowed name is resolved at most once a minute; a destination counts
  // when it is the name itself or the address the name resolves to now.
  const allowedIps = new Map(); // host -> { at, ips }
  const ipsOf = async (h) => {
    const c = allowedIps.get(h);
    if (c && Date.now() - c.at < 60000) return c.ips;
    let ips = [];
    try { ips = [await lookup(h)]; } catch { ips = c ? c.ips : []; }
    allowedIps.set(h, { at: Date.now(), ips });
    return ips;
  };
  const serverAllowed = async (name, ip, port, aliased) => {
    if (!allowed.length) return true;
    const n = String(name).toLowerCase();
    for (const a of allowed) {
      if (a.port !== port) continue;
      if (a.host === n) return true;
      if (aliased) continue; // a local alias counts by its name only
      if (a.host === ip) return true;
      if ((await ipsOf(a.host)).includes(ip)) return true;
    }
    return false;
  };
  // With a list, a destination text is only worth resolving when it is a
  // listed name or a dotted IPv4 address; anything else would be refused after
  // the lookup anyway, and the lookup itself would be a DNS query of the
  // client's choosing made from this server.
  const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  const worthResolving = (name) => !allowed.length || IPV4.test(name) ||
    allowed.some((a) => a.host === String(name).toLowerCase());
  const blockedClientSet = new Set(blockedClients.map((s) => String(s).trim()).filter(Boolean));
  const blockedServerSet = new Set(blockedServers.map((s) => String(s).trim()).filter(Boolean));
  const serverOptedOut = (ip, port) => blockedServerSet.has(ip) || blockedServerSet.has(ip + ':' + port);
  // A connection that has sent this many datagrams to one server is playing
  // there, not just pinging it from the server browser (one or two each):
  // logged once, so an abuse report ("this player, at this time, on my
  // server") can be matched to a real address.
  const PLAYING_AFTER = 100;
  const perIp = ipCounter(L.perIp);
  let limited = 0; // datagrams dropped by the per-connection rate limits
  const noteLimited = (ip) => {
    ++limited;
    // Logged in batches for the same reason as `lose` below.
    if (limited === 1 || limited % 100 === 0) say('rate limit dropped ' + limited + ' datagrams so far (latest from ' + ip + ')');
  };
  if (token !== null && String(token).length < 16) {
    throw new Error('token is too short to be a secret (need at least 16 characters)');
  }
  const expected = token === null ? null : Buffer.from('/' + token);
  // Constant-time, so response timing cannot be used to guess the token byte by byte.
  const tokenMatches = (url) => {
    if (expected === null) return false;
    const got = Buffer.from(String(url || '').split('?')[0]);
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  };
  // null when the upgrade may proceed, otherwise the HTTP status to refuse it
  // with: 401 for a wrong token, 403 for a tokenless request from a page not on
  // the allowlist.
  const admission = (req) => {
    if (expected === null && !allowlist) return null; // loopback, no rules set
    if (tokenMatches(req.url)) return null;
    const path = String(req.url || '').split('?')[0];
    // the lobby (lobby.mjs): /lobby with an allowed Origin, or /<token>/lobby
    if (path.endsWith('/lobby') && path !== '/lobby' && tokenMatches(path.slice(0, -'/lobby'.length))) return null;
    if (allowlist && (path === '/' || path === '' || path === '/lobby')) {
      return originAllowed(req.headers.origin, allowlist) ? null : 403;
    }
    return 401;
  };
  const clientIp = (req) => {
    const h = clientIpHeader && req.headers[clientIpHeader.toLowerCase()];
    return (typeof h === 'string' && h.trim()) || req.socket.remoteAddress || '?';
  };
  const refuse = (socket, status, text) => {
    socket.write('HTTP/1.1 ' + status + ' ' + text + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
  };

  // Plain HTTP answers /health (for the platform's checks) and the /resource
  // map-download route (resource.mjs), and 404s everything else -- including a
  // plain GET on the token path, and any /resource request that is not
  // admitted, so probing cannot tell a right guess from a wrong one.
  const resourceBuckets = new Map(); // client ip -> bucket
  let resourcesInFlight = 0;
  // The same admission as an upgrade, for /resource and /<token>/resource.
  const resourceAdmitted = (req, path) => {
    if (expected === null && !allowlist) return path === '/resource';
    if (path.endsWith('/resource') && path !== '/resource' && tokenMatches(path.slice(0, -'/resource'.length))) return true;
    return path === '/resource' && !!allowlist && originAllowed(req.headers.origin, allowlist);
  };
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
      return;
    }
    const path = String(req.url || '').split('?')[0];
    if (req.method !== 'GET' || !resourceAdmitted(req, path)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const ip = clientIp(req);
    // Every admitted answer carries CORS, refusals included: without it the
    // page sees a network error (status 0) instead of the reason.
    const cors = typeof req.headers.origin === 'string' ? { 'access-control-allow-origin': req.headers.origin, vary: 'Origin' } : {};
    // The URL is logged, and it arrives decoded from ?url=, so anything outside
    // printable ASCII (a newline would forge a log line) is re-escaped first.
    const printable = (u) => String(u).replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));
    const answer = (status, body, url) => {
      const text = typeof body === 'string';
      // nosniff and a sandbox CSP: the body comes from a community map
      // repository, and an XHTML document served from this origin could
      // otherwise run script here.
      res.writeHead(status, { ...cors, 'content-type': text ? 'text/plain' : 'text/xml',
                              'x-content-type-options': 'nosniff',
                              'content-security-policy': "default-src 'none'; sandbox",
                              ...(status === 200 ? { 'cache-control': 'public, max-age=86400' } : {}) });
      res.end(body);
      say('resource ' + status + ' ' + (text ? 0 : body.length) + ' ' + printable(url) + ' (' + ip + ')');
    };
    // AN ASYNC HANDLER MUST NOT THROW: in Node 22 an unhandled rejection ends
    // the process, and this is the only relay. Anything unexpected is a 500.
    try {
      const url = new URL(req.url, 'http://relay').searchParams.get('url');
      if (!url) return answer(400, 'missing ?url=', '-');
      if (resourceBuckets.size > 10_000) resourceBuckets.clear(); // bounded memory; a reset only forgives
      const key = clientKey(ip);
      if (!resourceBuckets.has(key)) resourceBuckets.set(key, bucket(L.resourcesPerMinute / 60, L.resourceBurst));
      if (!resourceBuckets.get(key).take(1)) return answer(429, 'too many map downloads, try again in a minute', url);
      if (resourcesInFlight >= L.resourceConcurrent) return answer(503, 'the relay is busy, try again', url);
      ++resourcesInFlight;
      try {
        const r = await fetchResource(url, { hosts: resourceHosts });
        answer(r.status, r.status === 200 ? r.body : r.reason, url);
      } finally {
        --resourcesInFlight;
      }
    } catch (e) {
      say('resource handler error: ' + e.message);
      if (!res.headersSent) { res.writeHead(500, cors); res.end(); } else res.destroy();
    }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: L.maxFrameBytes });
  // Local-game lobbies (lobby.mjs): introductions only, JSON, small frames.
  const lobby = createLobby({ log: say });
  const lobbyWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  lobbyWss.on('connection', (ws) => {
    const ip = ws.clientIp;
    lobby.connect(ws, ip);
    let done = false;
    const release = () => { if (!done) { done = true; perIp.close(clientKey(ip)); } };
    ws.on('close', release);
    ws.on('error', release);
  });
  server.on('upgrade', (req, socket, head) => {
    // Node takes its own error listener off an upgraded socket; without one, a
    // client resetting the connection mid-refusal would be an uncaught error.
    socket.on('error', () => {});
    const ip = clientIp(req);
    if (blockedClientSet.has(ip)) {
      say('refused a blocked player (' + ip + ')');
      return refuse(socket, 403, 'Forbidden');
    }
    const status = admission(req);
    if (status === 403) {
      say('refused an upgrade from origin ' + JSON.stringify(req.headers.origin || null) + ' (' + ip + ')');
      return refuse(socket, 403, 'Forbidden');
    }
    if (status !== null) {
      say('refused an upgrade without the token from ' + ip);
      return refuse(socket, 401, 'Unauthorized');
    }
    if (wss.clients.size + lobbyWss.clients.size >= L.total) {
      say('refused an upgrade from ' + ip + ': ' + L.total + ' connections already open');
      return refuse(socket, 503, 'Service Unavailable');
    }
    if (!perIp.tryOpen(clientKey(ip))) {
      say('refused an upgrade from ' + ip + ': ' + L.perIp + ' connections already open from there');
      return refuse(socket, 429, 'Too Many Requests');
    }
    // A handshake ws refuses (a bad key or version) never reaches 'connection',
    // whose close handler gives the slot back; give it back here instead.
    let accepted = false;
    socket.once('close', () => { if (!accepted) perIp.close(clientKey(ip)); });
    const upPath = String(req.url || '').split('?')[0];
    const target = upPath === '/lobby' || upPath.endsWith('/lobby') ? lobbyWss : wss;
    target.handleUpgrade(req, socket, head, (ws) => { accepted = true; ws.clientIp = ip; target.emit('connection', ws, req); });
  });
  server.listen(port, host);
  // The server binds asynchronously; address() is null until 'listening' fires.
  const ready = new Promise((res) => server.on('listening', res));
  const all = new Set();

  let udpOpen = 0; // UDP sockets made and not yet closed, for udpCount()
  wss.on('connection', (ws) => {
    ws.binaryType = 'nodebuffer';
    const ip = ws.clientIp;
    const packets = bucket(L.packetsPerSecond, L.packetBurst);
    const bytes = bucket(L.bytesPerSecond, L.byteBurst);
    const binds = bucket(L.bindsPerSecond, L.bindBurst);
    const destinations = destinationWindow(L.destinationsPerMinute);
    // handle -> dgram socket, from the BIND on (not from when the bind
    // finishes), so a second BIND of the handle or a disconnect in between
    // always finds it.
    const sockets = new Map();
    all.add(sockets);
    const resolved = new Map(); // host text -> ip. A DNS CACHE AND NOTHING ELSE.
    // handle -> Map<"ip:port", the address text the client actually sent to>.
    //
    // WHY NOT A REVERSE SCAN OF `resolved`. This used to find the echo name by
    // walking `resolved` for the first host whose IP matched rinfo.address,
    // which is only correct while no two host names share an address. Two
    // names on one IP -- an alias, a shared host, several servers behind one
    // NAT -- would echo the WRONG token, and the client matches replies to
    // peers BY THAT TEXT (see eWebNet::Recv), so the datagram would be
    // attributed to the wrong server. Latent in M-A, which talks to one
    // server at a time; live the moment M-B pings twenty from one page. It is
    // the same defect class as the client-side critical already fixed in this
    // milestone, so it is keyed the same way: to the destination the datagram
    // was actually sent to, not to a guess made backwards from the reply.
    //
    // It is also the filter for replies: a datagram from an address this
    // handle never sent to is dropped, like a NAT would, so nobody else on the
    // internet can push datagrams into the page through the relay's port.
    const peers = new Map();
    const sentTo = new Map(); // "ip:port" -> datagrams this connection sent there (the playing log)
    // Per-connection maps grow with each new destination; with no server list
    // a long session could add without end, so each is capped, oldest out.
    const MAP_CAP = 1024;
    const remember = (map, key, value) => {
      if (!map.has(key) && map.size >= MAP_CAP) map.delete(map.keys().next().value);
      map.set(key, value);
    };
    let tornDown = false;

    const send = (frame) => {
      if (ws.readyState !== ws.OPEN) return;
      // A page that does not read: drop datagrams rather than buffer them.
      if (frame.type === TYPE.DATA && ws.bufferedAmount > L.sendBufferBytes) return;
      ws.send(encode(frame));
    };
    const fail = (handle, reason) => send({ type: TYPE.ERROR, handle, port: 0, addr: '', payload: Buffer.from(reason, 'ascii') });

    const onFrame = async (raw) => {
      let f;
      try {
        f = decode(Buffer.from(raw));
      } catch (e) {
        say('dropped a bad frame from ' + ip + ': ' + e.message);
        return;
      }

      if (f.type === TYPE.BIND) {
        if (sockets.has(f.handle)) return fail(f.handle, 'handle ' + f.handle + ' is already bound');
        if (sockets.size >= L.socketsPerConnection) {
          return fail(f.handle, 'too many sockets on one connection (limit ' + L.socketsPerConnection + ')');
        }
        if (!binds.take(1)) return fail(f.handle, 'too many binds, slow down');
        const sock = dgram.createSocket('udp4');
        ++udpOpen;
        sock.once('close', () => { --udpOpen; });
        sockets.set(f.handle, sock);
        const byPeer = new Map();
        peers.set(f.handle, byPeer);
        sock.on('message', (msg, rinfo) => {
          // Echo back the text the client used for this peer, not rinfo.address:
          // the client cannot resolve names and matches replies by that text.
          // Keyed by ip:port, i.e. by the destination we sent to, so two names
          // on one IP cannot be confused with each other.
          const addr = byPeer.get(rinfo.address + ':' + rinfo.port);
          if (addr === undefined) return; // not a peer this handle sent to
          if (lose()) return;
          send({ type: TYPE.DATA, handle: f.handle, port: rinfo.port, addr, payload: msg });
        });
        sock.on('error', (e) => { say('udp error on handle ' + f.handle + ': ' + e.message); });
        sock.bind(0, () => {
          // CLOSE, a second BIND or a disconnect may have come first.
          if (tornDown || sockets.get(f.handle) !== sock) return;
          say('handle ' + f.handle + ' bound to udp port ' + sock.address().port);
          send({ type: TYPE.BOUND, handle: f.handle, port: sock.address().port, addr: '' });
        });
        return;
      }

      if (f.type === TYPE.CLOSE) {
        const sock = sockets.get(f.handle);
        if (sock) { sock.close(); sockets.delete(f.handle); }
        peers.delete(f.handle);
        return;
      }

      if (f.type === TYPE.DATA) {
        const sock = sockets.get(f.handle);
        if (!sock) return fail(f.handle, 'handle ' + f.handle + ' is not bound');
        // The rate limits come before everything else, name resolution
        // included, so a flood costs the relay as little as possible.
        if (!packets.take(1) || !bytes.take(f.payload.length)) return noteLimited(ip);
        if (!destinations.allow(f.addr + ':' + f.port)) {
          return fail(f.handle, 'too many new destinations this minute (limit ' + L.destinationsPerMinute + ')');
        }
        const alias = aliases.get(String(f.addr).toLowerCase() + ':' + f.port);
        if (!alias && !worthResolving(f.addr)) return fail(f.handle, 'this relay only carries players to its own server');
        let dst = alias || resolved.get(f.addr);
        if (!dst) {
          try {
            dst = await lookup(f.addr);
          } catch (e) {
            return fail(f.handle, 'cannot resolve ' + f.addr);
          }
        }
        const refusal = alias ? null : checkDestination(dst, f.port, { allowPrivate });
        if (refusal) return fail(f.handle, refusal);
        if (!(await serverAllowed(f.addr, dst, f.port, !!alias))) {
          return fail(f.handle, 'this relay only carries players to its own server');
        }
        if (serverOptedOut(dst, f.port)) {
          return fail(f.handle, 'server ' + dst + ':' + f.port + ' does not take web players (its owner opted out)');
        }
        // The lookups above wait; the handle may have been closed (or the
        // page gone) meanwhile, and sending on a closed socket throws.
        if (tornDown || sockets.get(f.handle) !== sock) return;
        // CACHE ONLY WHAT THE POLICY LET THROUGH. Caching before the check
        // meant a refused destination was remembered anyway, so the cache
        // filled up with names the relay will never send to and a later
        // policy change would be answered from stale state.
        if (!alias) remember(resolved, f.addr, dst);
        const byPeer = peers.get(f.handle);
        if (byPeer) remember(byPeer, dst + ':' + f.port, f.addr);
        const key = dst + ':' + f.port;
        const n = (sentTo.get(key) || 0) + 1;
        remember(sentTo, key, n);
        if (n === PLAYING_AFTER) log(ip + ' is playing on ' + key);
        if (lose()) return;
        sock.send(f.payload, f.port, dst);
      }
    };
    // AN ASYNC HANDLER MUST NOT THROW: an unhandled rejection ends the
    // process, and with it every player's game.
    ws.on('message', (raw) => {
      onFrame(raw).catch((e) => say('frame handler error: ' + e.message));
    });

    const teardown = () => {
      // 'error' is followed by 'close', so this runs twice; the IP slot must
      // be given back exactly once.
      if (tornDown) return;
      tornDown = true;
      perIp.close(clientKey(ip));
      for (const sock of sockets.values()) sock.close();
      sockets.clear();
      peers.clear();
      all.delete(sockets);
    };
    ws.on('close', teardown);
    ws.on('error', teardown);
  });

  return {
    ready,
    get port() { return server.address().port; },
    socketCount() { let n = 0; for (const s of all) n += s.size; return n; },
    udpCount() { return udpOpen; },
    droppedCount() { return dropped; },
    limitedCount() { return limited; },
    close() {
      // Clear each connection's socket map as we close it: a WebSocket close
      // handshake finishes asynchronously, and the per-connection teardown()
      // below runs later and would otherwise try to close these same
      // sockets again, which throws ERR_SOCKET_DGRAM_NOT_RUNNING.
      for (const s of all) { for (const sock of s.values()) sock.close(); s.clear(); }
      all.clear();
      for (const ws of wss.clients) ws.terminate();
      for (const ws of lobbyWss.clients) ws.terminate();
      wss.close();
      lobbyWss.close();
      server.close();
    },
  };
}

// CLI: node relay.mjs --port 8010 [--allow-private] [--drop <fraction>]
// pathToFileURL, not 'file://' + argv[1]: the string form never matches on Windows.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const drop = Number(arg('drop', 0));
  if (!(drop >= 0 && drop <= 1)) {
    console.error('[bridge] --drop takes a fraction between 0 and 1, got: ' + arg('drop', 0));
    process.exit(2);
  }
  // Environment variables win over flags, because a platform like Fly injects
  // configuration that way; the token in particular must never be a flag,
  // where it would show up in `ps` and in the platform's process listings.
  const host = process.env.BRIDGE_HOST || arg('host', '127.0.0.1');
  let relay;
  try {
    relay = startRelay({
      port: Number(process.env.PORT || arg('port', 8010)),
      host,
      token: process.env.BRIDGE_TOKEN || null,
      origins: parseOrigins(process.env.BRIDGE_ORIGINS),
      clientIpHeader: process.env.BRIDGE_CLIENT_IP_HEADER || null,
      // parseOrigins is a plain comma splitter; reusing it for hosts is deliberate.
      resourceHosts: parseOrigins(process.env.BRIDGE_RESOURCE_HOSTS).length
        ? parseOrigins(process.env.BRIDGE_RESOURCE_HOSTS) : undefined,
      // Abuse controls (see startRelay). Set as Fly secrets: player addresses
      // are personal data and must not sit in fly.toml or the repo.
      blockedClients: parseOrigins(process.env.BRIDGE_BLOCK_CLIENTS),
      blockedServers: parseOrigins(process.env.BRIDGE_BLOCK_SERVERS),
      localAliases: parseOrigins(process.env.BRIDGE_LOCAL_ALIASES),
      allowServers: parseOrigins(process.env.BRIDGE_ALLOW_SERVERS),
      allowPrivate: process.argv.includes('--allow-private'),
      drop,
      log: (m) => console.log('[bridge] ' + m),
    });
  } catch (e) {
    console.error('[bridge] ' + e.message);
    process.exit(2);
  }
  relay.ready.then(() => {
    console.log('[bridge] listening on ws://' + host + ':' + relay.port +
                (process.env.BRIDGE_TOKEN ? ' (token accepted)' : ' (no token)') +
                (parseOrigins(process.env.BRIDGE_ORIGINS).length ? ' (open to pages from ' + parseOrigins(process.env.BRIDGE_ORIGINS).join(', ') + ')' : '') +
                (process.env.BRIDGE_CLIENT_IP_HEADER ? ' (client IP from ' + process.env.BRIDGE_CLIENT_IP_HEADER + ')' : '') +
                (process.env.BRIDGE_RESOURCE_HOSTS ? ' (map downloads from ' + process.env.BRIDGE_RESOURCE_HOSTS + ')' : '') +
                (parseOrigins(process.env.BRIDGE_BLOCK_CLIENTS).length ? ' (' + parseOrigins(process.env.BRIDGE_BLOCK_CLIENTS).length + ' blocked players)' : '') +
                (parseOrigins(process.env.BRIDGE_ALLOW_SERVERS).length ? ' (only to ' + parseOrigins(process.env.BRIDGE_ALLOW_SERVERS).join(', ') + ')' : '') +
                (parseOrigins(process.env.BRIDGE_BLOCK_SERVERS).length ? ' (' + parseOrigins(process.env.BRIDGE_BLOCK_SERVERS).length + ' servers opted out)' : '') +
                (process.argv.includes('--allow-private') ? ' (private destinations ALLOWED - local testing only)' : '') +
                (drop > 0 ? ' DISCARDING ' + (drop * 100) + '% OF DATAGRAMS - testing aid, see README' : ''));
  });
}
