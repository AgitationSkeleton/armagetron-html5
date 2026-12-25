// web/page/touch-prefs.js: the touch settings, their defaults and what they do to the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPageModule } from './load-page-module.mjs';

const P = loadPageModule('web/page/touch-prefs.js', 'AATouchPrefs');

test('read: the defaults for anything missing or unknown', () => {
  const p = P.read(() => null);
  assert.deepEqual({ ...p }, { touch: 'auto', orient: 'auto', tscheme: 'halves', tbrake: 'on', tsize: 'medium', topacity: '100' });
  const q = P.read((k) => ({ touch: 'off', tscheme: 'swipe', topacity: '40', tsize: 'huge' })[k] || null);
  assert.equal(q.touch, 'off');
  assert.equal(q.tscheme, 'swipe');
  assert.equal(q.topacity, '40');
  assert.equal(q.tsize, 'medium', 'an unknown size is the default');
  const store = { getItem: (k) => (k === 'h5.tbrake' ? 'off' : null) };
  assert.equal(P.load(store).tbrake, 'off');
  assert.equal(P.load(null).tbrake, 'on');
});

test('layout: ?layout= wins, then the setting; auto follows the phone', () => {
  const p = P.read(() => null);
  assert.equal(P.layout(p, null), null);
  assert.equal(P.layout({ ...p, orient: 'portrait' }, null), 'portrait');
  assert.equal(P.layout({ ...p, orient: 'portrait' }, 'landscape'), 'landscape');
});

test('apply: the scheme, brake, size and opacity on <html>', () => {
  const classes = new Set(['aa-scheme-pad', 'other']);
  const props = {};
  const root = { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
                 style: { setProperty: (k, v) => { props[k] = v; } } };
  P.apply(root, P.read((k) => ({ tscheme: 'swipe', tbrake: 'off', tsize: 'large', topacity: '60' })[k] || null));
  assert.deepEqual([...classes].sort(), ['aa-nobrake', 'aa-scheme-swipe', 'other']);
  assert.deepEqual(props, { '--aa-tk': '1.25', '--aa-to': '0.6' });
});

test('every choice in the Settings screen is one touch-prefs.js knows, and the other way round', async () => {
  const { readRepoFile } = await import('./load-page-module.mjs');
  const html = readRepoFile('web/shell.html');
  for (const [key, values] of Object.entries(P.CHOICES)) {
    const m = html.match(new RegExp('<select id="h5' + key + '" data-touch="' + key + '">(.*?)</select>'));
    assert.ok(m, 'a select for h5.' + key);
    const opts = [...m[1].matchAll(/value="([^"]+)"/g)].map((x) => x[1]);
    assert.deepEqual(opts, [...values], key);
  }
});
