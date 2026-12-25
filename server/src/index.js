// The online game's server: one Cloudflare Worker.
//
//   /lobbies            the master server: every listed room (lobby.js)
//   /rooms/...          a room: made, joined over a WebSocket, its game relayed (room.js)
//   /scores...          the score board: match results and kills/deaths (scores.js)
//   /health             that the server is up

import { preflight, json, text } from './http.js';
import { handleLobbies } from './lobby.js';
import { handleRooms } from './room.js';
import { handleScores } from './scores.js';

export { Lobby } from './lobby.js';
export { Room } from './room.js';
export { Scores } from './scores.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return preflight(env, request);
    try {
      if (url.pathname === '/lobbies') return await handleLobbies(request, env);
      if (url.pathname === '/rooms' || url.pathname.startsWith('/rooms/')) return await handleRooms(request, env, url);
      if (url.pathname === '/scores' || url.pathname.startsWith('/scores/')) return await handleScores(request, env, url);
      if (url.pathname === '/health') return json(env, request, { ok: true, time: Date.now() });
      if (url.pathname === '/') return text(env, request, 'The light cycle game server. The game is at https://tron.viosarcade.xyz/\n');
      return json(env, request, { error: 'not found' }, 404);
    } catch (e) {
      // (what went wrong stays in the server's own log: no internals in a reply)
      console.error(e);
      return json(env, request, { error: 'server' }, 500);
    }
  },
};
