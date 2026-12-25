// The security review's checks (SECURITY.md), run by run.mjs against the same local server. Each
// is named "sec: ..." and failed on the code before its fix.

import { rawSocket } from './rawws.mjs';

export async function security({ SERVER, WS, ORIGIN, ok, sleep, post, logged, ADMIN }) {
  const opened = [];
  const sock = async (code, ip) => {
    const s = rawSocket(`${WS}/rooms/${code}/ws`, { Origin: ORIGIN, 'CF-Connecting-IP': ip });
    opened.push(s);
    await s.ready;
    return s;
  };
  const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(20); } return !!fn(); };
  const makeFrom = (ip, body = {}) => post('/rooms', body, ORIGIN, { 'CF-Connecting-IP': ip });

  try {
    // ---- 1: a socket whose member is gone is not heard ------------------------------------------
    {
      const { code } = await (await makeFrom('10.1.0.1')).json();
      const host = await sock(code, '10.1.0.1');
      host.text({ type: 'hello', name: 'Host', token: 'sec-host-token-1' });
      await until(() => host.got.some((m) => m.type === 'welcome'));
      const bad = await sock(code, '10.1.0.2');
      bad.text({ type: 'hello', name: 'Bad', token: 'sec-bad-token-01' });
      await until(() => bad.got.some((m) => m.type === 'welcome'));
      bad.text({ type: 'ready', ready: true });
      await sleep(150);
      host.text({ type: 'start' });
      await until(() => bad.got.some((m) => m.type === 'start'));
      bad.binary([0, 1, 2, 3]);
      await until(() => host.packets.length === 1);
      const relayedBefore = host.packets.length === 1;
      host.text({ type: 'kick', member: bad.got.find((m) => m.type === 'welcome').you });
      await until(() => bad.closeCode !== null);
      const chats = host.got.filter((m) => m.type === 'chat').length;
      // (this client never answers the close: a browser would, a script need not)
      bad.text({ type: 'chat', text: 'still here' });
      bad.text({ type: 'joingame' });
      bad.binary([0, 4, 5, 6]);
      await sleep(500);
      ok(relayedBefore && host.packets.length === 1 && host.got.filter((m) => m.type === 'chat').length === chats,
        'sec: a kicked member\'s socket, kept open, can no longer chat or send datagrams to the host');

      // the same for a socket replaced by a newer one with the same token
      const a = await sock(code, '10.1.0.3');
      a.text({ type: 'hello', name: 'Twice', token: 'sec-twice-token1' });
      await until(() => a.got.some((m) => m.type === 'welcome'));
      const b = await sock(code, '10.1.0.3');
      b.text({ type: 'hello', name: 'Twice', token: 'sec-twice-token1' });
      await until(() => b.got.some((m) => m.type === 'welcome') && a.closeCode !== null);
      const before = host.got.filter((m) => m.type === 'chat').length;
      a.text({ type: 'chat', text: 'old socket' });
      await sleep(400);
      ok(host.got.filter((m) => m.type === 'chat').length === before, 'sec: a socket replaced by a reconnection is no longer heard');
      b.text({ type: 'chat', text: 'new socket' });
      ok(await until(() => host.got.some((m) => m.type === 'chat' && m.text === 'new socket')), 'and the new socket is');
    }

    // ---- 2: one address cannot fill a room's waiting places --------------------------------------
    {
      const { code } = await (await makeFrom('10.2.0.1')).json();
      const host = await sock(code, '10.2.0.1');
      host.text({ type: 'hello', name: 'Host', token: 'sec-host-token-2' });
      await until(() => host.got.some((m) => m.type === 'welcome'));
      const idle = [];
      for (let i = 0; i < 5; i++) idle.push(await sock(code, '10.2.9.9'));
      await sleep(300);
      ok(idle.slice(0, 4).every((s) => s.closeCode === null) && idle[4].closeCode === 4008,
        'sec: one address may keep at most 4 sockets waiting for their hello (the 5th is closed 4008)');
      const guest = await sock(code, '10.2.0.2');
      guest.text({ type: 'hello', name: 'Guest', token: 'sec-guest-token2' });
      ok(await until(() => guest.got.some((m) => m.type === 'welcome')), 'and someone else still gets in');

      // ---- 3: the owner's log has a budget per room ------------------------------------------------
      guest.text({ type: 'ready', ready: true });
      await sleep(150);
      host.text({ type: 'start' });
      await until(() => guest.got.some((m) => m.type === 'start'));
      await sleep(300);
      const n0 = logged.length;
      for (let i = 0; i < 40; i++) { guest.text({ type: i % 2 ? 'joingame' : 'leavegame' }); await sleep(60); }
      await sleep(800);
      ok(logged.length - n0 <= 12, `sec: going in and out of a game cannot flood the owner's log (${logged.length - n0} lines for 40 toggles)`);
    }

    // ---- 4: room making counts an IPv6 /48 too ----------------------------------------------------
    {
      let made = 0;
      for (let i = 0; i < 36; i++) if ((await makeFrom(`2001:db8:4848:${(i + 1).toString(16)}::1`)).status === 200) made++;
      const more = await makeFrom('2001:db8:4848:ff::1');
      const other = await makeFrom('2001:db8:4949:1::1');
      ok(made === 36 && more.status === 429 && other.status === 200,
        `sec: rooms made from one IPv6 /48 are limited (36 per 10 min) even from different /64s (${made}, ${more.status}, ${other.status})`);
    }

    // ---- 5: bodies are read with a cap --------------------------------------------------------------
    // (wrangler dev takes in a whole body before the Worker sees it, so these cannot show the memory
    // saved, only that a big body, with or without a length, is still refused)
    {
      const big = 'x'.repeat(3 * 1024 * 1024);
      const a = await post('/rooms', big);
      const b = await post('/scores', big);
      const chunked = await fetch(SERVER + '/scores', { method: 'POST', duplex: 'half', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('x'.repeat(3000))); c.close(); } }) });
      ok(a.status === 413 && b.status === 413 && chunked.status === 413, `sec: a big body, with or without a length, is refused (read with a cap) (${a.status}, ${b.status}, ${chunked.status})`);
    }

    // ---- 6: a JSON body that is not an object -------------------------------------------------------
    {
      const r = await makeFrom('10.6.0.1', 'null');
      const a = await post('/scores/admin/remove', 'null', ORIGIN, { Authorization: 'Bearer ' + ADMIN });
      ok(r.status === 200 && a.status === 400, `sec: a body of "null" makes a default room and a 400 for admin, never a 500 (${r.status}, ${a.status})`);
    }

    // ---- 7, 8: one name plays one match at a time, and at most 30 an hour -------------------------
    {
      const ip = { 'CF-Connecting-IP': '10.7.0.1' };
      const start = async () => (await (await post('/scores/start', { mode: 'deathmatch' }, ORIGIN, ip)).json()).token;
      const sub = (b) => post('/scores', { mode: 'deathmatch', arena: 'grid', online: false, bots: 2, kills: 3, deaths: 1, win: true, secs: 10, ...b }, ORIGIN, ip);
      const t1 = await start(), t2 = await start();
      const first = await sub({ token: t1, name: 'Dup' });
      const second = await sub({ token: t2, name: 'Dup' });
      ok(first.status === 200 && second.status === 400 && (await second.json()).error === 'overlap',
        'sec: two results for one name whose matches would overlap: the second is refused');
      ok((await sub({ token: t2, name: 'Dup2' })).status === 200, 'and its token is still good for another name');

      const admin = { Authorization: 'Bearer ' + ADMIN };
      let kept = 0;
      for (let i = 0; i < 30; i++) {
        const r = await sub({ token: await start(), name: 'Many' });
        if (r.status !== 200) break;
        kept++;
        // (moved back so that the next match does not overlap it, all within the hour)
        await post('/scores/admin/backdate', { id: (await r.json()).id, days: (31 - i) / 1440 }, ORIGIN, admin);
      }
      const ip2 = { 'CF-Connecting-IP': '10.7.0.2' };
      const tok = (await (await post('/scores/start', { mode: 'deathmatch' }, ORIGIN, ip2)).json()).token;
      const over = await post('/scores', { token: tok, name: 'Many', mode: 'deathmatch', arena: 'grid', online: false, bots: 2, kills: 3, deaths: 1, win: true, secs: 10 }, ORIGIN, ip2);
      ok(kept === 30 && over.status === 429, `sec: one name records at most 30 results an hour, from any address (${kept}, ${over.status})`);

      // ---- 9: the board is kept in memory, and a new result shows at once ------------------------------
      const b1 = await (await fetch(`${SERVER}/scores?period=all`)).json();
      const fresh = await sub({ token: await start(), name: 'Fresh' });
      const b2 = await (await fetch(`${SERVER}/scores?period=all`)).json();
      const recent = await (await fetch(`${SERVER}/scores/recent`)).json();
      ok(fresh.status === 200 && !b1.rows.some((r) => r.name === 'Fresh') && b2.rows.some((r) => r.name === 'Fresh') && recent.rows[0].name === 'Fresh',
        'sec: the kept board and recent list take a new result at once');
    }

    // ---- 10: the list is searched by the Worker ------------------------------------------------------
    {
      const { code } = await (await makeFrom('10.10.0.1', { name: 'Zebra Crossing' })).json();
      const host = await sock(code, '10.10.0.1');
      host.text({ type: 'hello', name: 'Host', token: 'sec-host-token-10' });
      await until(() => host.got.some((m) => m.type === 'welcome'));
      let hit = false, miss = true;
      for (let i = 0; i < 30 && !hit; i++) {
        hit = (await (await fetch(`${SERVER}/lobbies?q=zebra%20crossing`)).json()).rooms.some((r) => r.code === code);
        if (!hit) await sleep(150);
      }
      miss = !(await (await fetch(`${SERVER}/lobbies?q=zebra%20nomatch`)).json()).rooms.some((r) => r.code === code);
      const all = (await (await fetch(`${SERVER}/lobbies`)).json()).rooms;
      ok(hit && miss && all.length <= 200 && all.every((r) => !('stored' in r) && !('seen' in r)),
        'sec: the list (searched by the Worker from a copy kept 1 s) still finds by words, at most 200, no internal fields');
    }
  } finally {
    for (const s of opened) s.end();
  }
}
