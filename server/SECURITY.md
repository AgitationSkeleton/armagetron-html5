# Server security review

2026-12-25. An adversarial review of the Worker in `server/src/` (routing, rooms, lobby, scores,
name rules, Discord log, `wrangler.jsonc`) and of how the page (`web/page/online.js`, the ONLINE
part of `web/page/shell-ui.js`, the `room` link in `lan.js`) uses what the server sends. Compared
with ShareDoom's review (`sharedoom-priv/docs/SECURITY-REVIEW.md`), which this server was ported
from.

Only local instances were attacked: `wrangler dev` with a mock webhook (`test/run.mjs`). Nothing
was deployed.

Every fix has a check named `sec: ...` in `test/security.mjs` (against the server) or
`test/unit.mjs` (the helpers in `src/guard.js`), both run by `test/run.mjs`. With the fixes in
`src/` stashed, 10 checks failed (findings 1 to 5, 7 and 9); the others are regression checks
that cannot see the bug from outside (noted below). With the fixes, all pass.

Testing note: `wrangler dev` takes `CF-Connecting-IP` as the client sends it, so the tests speak
from many addresses. On Cloudflare the edge writes that header itself. `test/rawws.mjs` is a bare
WebSocket client that does what a browser never does (keeps talking after a close).

## Threat model

- **Anyone can call the server.** The Origin check (`http.js allowedOrigin`) stops other web
  pages from making rooms, opening room sockets and posting scores in a visitor's browser. A
  script outside a browser can send any Origin, so the check is no authentication. GET routes
  (`/lobbies`, `/rooms/<code>`, `/scores`, `/scores/recent`) are public by design.
- **No accounts.** A member is a WebSocket plus a token the page makes (18 random bytes in
  localStorage) and never shows anyone. A name is whatever the page says.
- **The host is trusted with the game.** The host's browser runs the match (it is the game
  server): its datagrams, roster and results are what the others see. The room only relays.
- **Costs matter.** Every Durable Object request, WebSocket message, storage write and Discord
  message is billed or rate-limited somewhere, so floods are findings even when nothing leaks.

## Findings

| # | Severity | Finding | Fix | Check |
|---|----------|---------|-----|-------|
| 1 | Medium | **A kicked, dropped or replaced member's socket kept talking.** `drop()` closes the socket, but a client that never answers the close keeps sending, and messages on it still ran as that member: chat in their name, `joingame` (with a log line), and binary datagrams relayed to the host after a kick. A socket replaced by a reconnection (same token) did the same. | `room.js` `live(conn)` (288): a socket is heard only while its member is still in the room and this is the member's current socket; else it is closed and ignored. Checked for every message (257) and in `packet()` (588). | `a kicked member's socket, kept open, can no longer chat or send datagrams to the host`, `a socket replaced by a reconnection is no longer heard` |
| 2 | Medium | **One address could fill a room's waiting places.** The 16 places for sockets that have not said hello were shared by everyone; one address holding 16 (each lives 10 s, then reopened) kept anyone from joining a listed room. | At most `WAITING_PER_IP` (4) waiting sockets per address (IPv4, or IPv6 /64) in a room (`room.js` 70, 247); more are closed 4008 `busy`. | `one address may keep at most 4 sockets waiting for their hello (the 5th is closed 4008)` |
| 3 | Medium | **Members and hosts could flood the owner's Discord log.** `joingame`/`leavegame` each sent a log line and were limited only by the 20 JSON messages a second: 40 toggles gave 40 webhook calls. A host could do the same with `start`/`ended`. Discord answers a flood with 429s and can disable the webhook. ShareDoom's review counted on the per-address limits for log volume, but these messages have none. | Per room: at most `LOG_MAX` (12) lines in 10 minutes; "Room created" and "Room closed" always go (`room.js` 76, `log()` 298). Per isolate: at most 30 messages a minute in all (`discord.js` 35, 40), which also bounds score lines. | `going in and out of a game cannot flood the owner's log` |
| 4 | Medium | **Room making could be multiplied with IPv6.** The limit of 12 rooms per 10 min counts an IPv6 /64, but a free tunnel gives anyone a /48: 65,536 /64s, so about 786,000 rooms per 10 min. | A second limit per IPv6 /48: 36 rooms per 10 min (`lobby.js` 24, 62; `guard.js prefix48` 42). IPv4 keeps its per-address limit (carrier NAT makes wider IPv4 limits unfair). | `rooms made from one IPv6 /48 are limited (36 per 10 min) even from different /64s`, `an IPv6 address widens to its /48, IPv4 not at all` |
| 5 | Medium | **One name could collect parallel results.** Tokens are cheap (120 per 10 min per address) and each only proves that time has passed, so a script could take many tokens, wait once, and post them all for one name as separate wins, up to 40 per 10 min per address and without limit across addresses. | A name plays one match at a time: a result whose match (`now - secs` to now) starts more than 5 s before that name's last result ended is refused (`overlap`). A name records at most 30 results an hour, from any address (`scores.js` 38-39, 119-120). | `two results for one name whose matches would overlap: the second is refused`, `one name records at most 30 results an hour, from any address` |
| 6 | Low | **Floods of GETs reached the one Lobby and the one Scores object each time.** `GET /lobbies` called the global Lobby (which also takes every room's reports), and `GET /scores` ran a GROUP BY over up to 100,000 rows per request. The list also had no size cap, and the Lobby wrote storage on every room report (every 15 s per room, plus up to one a second on changes). | Each Worker keeps the whole list for 1 s and searches it itself (`lobby.js` 87-102, `guard.js searchRooms`); a reply has at most 200 rooms and the Lobby keeps at most 1,000. A room is written to storage at most once a minute (52). The Scores object keeps each list in memory for 30 s or until the next result or removal (`scores.js cachedList` 134). | `the list (searched by the Worker from a copy kept 1 s) still finds by words, at most 200, no internal fields`, `one list reply has at most 200 rooms`, `the kept board and recent list take a new result at once` (regression checks: a flood's cost cannot be seen from outside) |
| 7 | Low | **A body of `null` crashed room making.** `POST /rooms` with the JSON `null` threw on `body.access` and gave a 500. | A body that is not an object makes a default room (`room.js` 142); the admin routes answer 400. | `a body of "null" makes a default room and a 400 for admin, never a 500` |
| 8 | Low | **Bodies were read whole before their size was checked.** `request.text()` took in a body of any size (up to the platform's limit) before the 2-4 KB check, in the Worker's 128 MB. | `http.js readBody` (47): refused from its Content-Length, else read as a stream and cut at the cap. Used for room making, scores and admin. | `a big body, with or without a length, is refused (read with a cap)` (regression check: `wrangler dev` buffers bodies, so the memory saved cannot be seen) |
| 9 | Low | **Limiter maps were pruned loosely.** A room's wrong-password counts kept one entry per address until that address came back; the Lobby's and Scores' maps were pruned only of stale keys, so a burst from many addresses could grow them past their bound. | `guard.js Limiter`: a sliding window per key whose map never holds more than its cap (stale keys first, then the oldest). Used for passwords, room making, score limits and log budgets. `ipKey` also caps a forged address at 64 characters (`http.js` 85). | `the limiter's map stays bounded`, `the limiter allows max hits per window`, `a forged long address makes a short key` |
| 10 | Low | **Token reuse raced only by luck.** Two posts of one score token could both pass the "used" check (there is an `await` between check and write); the nonce's primary key then threw, giving a 500 rather than a refusal. | The nonce is taken with `INSERT OR IGNORE` before the result is written; if it was already taken, `token used` (`scores.js` 122). | covered by `a token is used once` |
| 11 | Info | **The page put server numbers and colours into HTML unchecked.** Names and text were escaped, but counts, pings, times, scores and the room's slot colours went into `innerHTML` and a `style` attribute as sent. The server cleans all of them, so this was not exploitable; a fault there would have become markup. | `shell-ui.js` `num()` and `hexOr()` (970-971): numbers through `Number`, colours only `#rrggbb`, in the room list, the room's slots, the result line and the score table. | none (no page test harness here); checked by reading |

## Checked and found sound

- **Identity and routing:** the server sets every member's id and peer. Members' datagrams go
  only to the host, marked with the sender's real peer; a member's datagram to another peer is
  dropped. Only the host sends `settings`, `access`, `kick`, `start`, `ended`, `roster` and
  `results`, and the host is only the first member in, or the member the server hands the room on
  to.
- **Hellos:** one at a time per socket; at most 16 waiting sockets per room and 10 s each; rate
  budgets belong to the member and carry over a reconnection (all from ShareDoom's review, kept).
- **Passwords:** hashed with the room code, never sent or logged; 5 wrong a minute per address,
  30 per room.
- **Kicks:** ban the token and the address (not the host's own), at most 64 bans.
- **Injection:** every SQL value is a bound parameter. JSON keys never reach an object lookup
  unchecked (`Object.hasOwn` for arenas, fixed lists for modes, sizes, teams, access). `JSON.parse`
  makes `__proto__` an own key, and nothing spreads or merges client objects. Names lose control,
  invisible and `<>&"\` characters and Zalgo marks (`cleanName`); chat loses control and invisible
  characters. The page escapes names and chat (`esc`) and draws icons only from `#rrggbb`.
- **Discord:** `plain()` escapes markdown and removes control and bidi characters;
  `allowed_mentions: {parse: []}` stops pings; the webhook is only in `env`.
- **Score tokens:** HMAC-SHA-256 (cut to 128 bits) with a 256-bit key kept in storage, bound to
  the mode, single use, at most a day old, and no longer match than time since the token. Values
  are bounded (kills and deaths at most one a second, matches at least 10 s).
- **Admin:** SHA-256 digests compared with `timingSafeEqual`; no secret, no admin. The preflight
  allows only `Content-Type`, so no other page can send the bearer token. `backdate` works only
  with the `SCORES_TEST` var, which `wrangler.jsonc` does not set.
- **Leaks:** room views, room info and the list carry no tokens, passwords or addresses (the
  host's country is shown, as in ShareDoom). Errors reply `{error: 'server'}` only.
- **CORS:** `:*` entries take a port number only; no `null` origin.
- **The page:** `?server=` counts only on an http page on localhost, so a link cannot point the
  real site at another server. The `room` link in `lan.js` delivers datagrams only while a room
  game is on, by peer number.

## Accepted risks

- **Scores are what pages say.** With no accounts, anyone can post results under any name,
  and a room's host decides everyone's kills, deaths and wins (each page posts its own row from the
  host's `results`). The checks bound the rate (per address, per name), the values and the time;
  they do not prove a match happened. Names that differ only by case or by a lookalike letter are
  different players on the board. Bad entries are removed with the admin routes.
- **Flooding the board with many names** is bounded only per address (40 results per 10 min,
  IPv4 or /64), not per /48.
- **Invite-only rooms can be found by guessing codes** (6 of 31 characters, about 8.9e8;
  `GET /rooms/<code>` and room sockets have no limit). "Invite only" means unlisted; a password is
  the protection. Recommended: a Cloudflare WAF rate-limiting rule on `/rooms/*`.
- **Wrong-password lockout:** many addresses can use up a room's 30 wrong guesses a minute, and
  the right password then waits too.
- **The host is trusted with the game:** its datagrams can desync or end members' games, and its
  roster and results are shown as sent (cleaned).
- **Names are not unique in a room.** A member can take another's name (or the host's) for chat
  and the slot list; the host's results are matched by name, so two players with one name both get
  the same row (and the overlap check then keeps only one).
- **Room sockets are not hibernated** (`ws.accept()`): a room is billed for its whole open time.
  It closes 60 s after it is empty.
- **Relay volume:** a host may send 1,500 datagrams a second (4 KB each at most) and a member 250;
  the room relays them. This is the game's own traffic.
- **Per-isolate limits:** the Discord budget and the Worker's list copy are per isolate, so with
  many isolates the totals are higher (still bounded per room and per address).
- **Global room count:** at most 12 rooms per address and 36 per IPv6 /48 in 10 minutes; a room
  without a connected host is never listed and closes after 60 s; the list keeps 1,000.
- **Admin attempts are not rate-limited:** the secret should be long and random (it is compared in
  constant time).
