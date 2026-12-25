// The server's log for its owner: a message to a Discord channel's webhook for each lobby event
// worth knowing (a room made, a game started, the room closed; drop-ins and scores go silent).
// The webhook is the DISCORD_WEBHOOK secret, never in the repository. Without it nothing is
// sent. A message that fails is let go: the game never waits on it.

import { visible } from './http.js';
import { Limiter } from './guard.js';

// Names as they are, not as Discord's formatting would take them.
export function plain(s) {
  return visible(String(s == null ? '' : s)).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/[\\*_~`|>#[\]()<:@-]/g, '\\$&').slice(0, 100);
}

export function lasted(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + ' s';
  const m = Math.round(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}

const MODES = { deathmatch: 'Deathmatch', rounds: 'Rounds' };

// "Deathmatch on Pillars (large), 5 min, 25 kills"
export function gameText(g) {
  g = g || {};
  const parts = [(MODES[g.mode] || 'Deathmatch') + ' on ' + (g.arenaName || g.arena || 'the grid') + (g.size ? ` (${g.size})` : '')];
  if (g.time) parts.push(g.time + ' min');
  if (g.score) parts.push(g.score + (g.mode === 'rounds' ? ' points' : ' kills'));
  return plain(parts.join(', '));
}

// At most SENT_MAX messages a minute from one isolate, whatever asks: Discord allows a webhook
// about 30 a minute and answers a flood with 429s and then a ban of the webhook. (Rooms also
// have their own budget: room.js log().)
const SENT_MAX = 30;
const sent = new Limiter(60000, 1);

export function discord(env, ctx, text, opts = {}) {
  if (!env || !env.DISCORD_WEBHOOK) return;
  if (!sent.hit('all', SENT_MAX)) return;
  const send = fetch(env.DISCORD_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'Tron server', content: String(text).slice(0, 1900), allowed_mentions: { parse: [] },
      ...(opts.silent ? { flags: 4096 } : {}),
    }),
  }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(send);
}
