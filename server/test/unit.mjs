// Checks of the server's plain helpers, loaded straight into Node (no Worker needed).

import { Limiter, prefix48, searchRooms } from '../src/guard.js';
import { ipKey } from '../src/http.js';

export function unit(ok) {
  // the limiter counts in its window and never keeps more than maxKeys keys
  const l = new Limiter(1000, 100);
  ok(l.hit('a', 2, 0) && l.hit('a', 2, 10) && !l.hit('a', 2, 20) && l.hit('a', 2, 1015), 'sec: the limiter allows max hits per window');
  for (let i = 0; i < 5000; i++) l.count('k' + i, true, 2000 + i);
  ok(l.map.size <= 100, `sec: the limiter's map stays bounded (wrong passwords from many addresses, room makers): ${l.map.size} keys`);

  ok(prefix48(ipKey('2001:db8:aa:bb::1')) === '2001:db8:aa::/48' && prefix48(ipKey('2001:db8:aa:cc:1:2:3:4')) === '2001:db8:aa::/48'
    && prefix48(ipKey('203.0.113.9')) === null && prefix48(ipKey('::ffff:203.0.113.9')) === null, 'sec: an IPv6 address widens to its /48, IPv4 not at all');
  ok(ipKey('x'.repeat(5000)).length <= 64, 'sec: a forged long address makes a short key');

  const rooms = Array.from({ length: 500 }, (_, i) => ({ code: 'R' + i, name: i % 2 ? 'Odd room' : 'Even room', hostName: 'h', game: { mode: 'deathmatch', arenaName: 'Pillars' }, created: 1000 - i }));
  const page = searchRooms(rooms, '', 200);
  ok(page.length === 200 && page[0].created === 501, 'sec: one list reply has at most 200 rooms, oldest first');
  ok(searchRooms(rooms, 'odd pillars', 1000).length === 250 && searchRooms(rooms, 'odd nope', 1000).length === 0, 'and words still filter it');
}
