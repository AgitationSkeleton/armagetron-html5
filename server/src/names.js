// Name rules for names shown on the server's public lists. The rule set comes from the
// NAME_RULES secret (JSON: { strong: [], weak: [], allow: [] }); without it every name passes.

const SUB = { 0: 'o', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'l', '+': 't', '€': 'e' };

// (letters of other scripts that look like Latin ones read as those)
const LOOK = {
  '\u0430': 'a', '\u0432': 'b', '\u0435': 'e', '\u0451': 'e', '\u0437': '3', '\u043a': 'k', '\u043c': 'm', '\u043d': 'h',
  '\u043e': 'o', '\u043f': 'n', '\u0440': 'p', '\u0441': 'c', '\u0442': 't', '\u0443': 'y', '\u0445': 'x', '\u044c': 'b',
  '\u0456': 'i', '\u0457': 'i', '\u0458': 'j', '\u0455': 's', '\u0501': 'd', '\u04cf': 'l', '\u051b': 'q', '\u051d': 'w',
  '\u03b1': 'a', '\u03b2': 'b', '\u03b3': 'y', '\u03b5': 'e', '\u03b7': 'n', '\u03b9': 'i', '\u03ba': 'k', '\u03bc': 'u',
  '\u03bd': 'v', '\u03bf': 'o', '\u03c1': 'p', '\u03c4': 't', '\u03c5': 'u', '\u03c7': 'x', '\u03f2': 'c', '\u0131': 'i',
  '\u0251': 'a', '\u0261': 'g', '\u0280': 'r', '\u026a': 'i', '\u1d04': 'c', '\u1d0b': 'k', '\u1d1c': 'u',
};
const strip = (s) => [...String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()].map((c) => LOOK[c] ?? c).join('');
const collapse = (s) => s.replace(/(.)\1+/g, '$1');

// Every way the name might be read: '1' as i or as l, and a looser reading where
// q, 6 and 9 are g, l is i, and a closing 'uh'/'ah' is 'a'. nameOk also reads each
// one backwards, so a word written in reverse ("reggin") is caught too.
const LOOSE = { q: 'g', 6: 'g', 9: 'g', l: 'i' };
function readings(name) {
  const base = strip(name);
  const out = ['i', 'l'].map((one) => [...base].map((c) => (c === '1' ? one : SUB[c] ?? c)).join(''));
  const loose = [...base].map((c) => LOOSE[c] ?? (c === '1' ? 'i' : SUB[c] ?? c)).join('').replace(/(uh|ah|ua)(?=[^a-z]|$)/g, 'a');
  if (!out.includes(loose)) out.push(loose);
  return out;
}
const backwards = (s) => [...s].reverse().join('');
// READ BACKWARDS, ONLY THE LONG WORDS, AND NOT 'ing'. A short blocked stem turns up
// in ordinary words read backwards, and English '-gging' backwards ('bagging')
// holds a slur; no slur written backwards holds 'ing', so it is taken out first.
const REV_MIN = 5;
const unIng = (s) => s.replace(/ing/g, '.');

function words(text) {
  const parts = text.split(/[^a-z]+/).filter(Boolean);
  const out = [];
  let run = '';
  for (const p of parts) {
    if (p.length === 1) { run += p; continue; }
    if (run) { out.push(run); run = ''; }
    out.push(p);
  }
  if (run) out.push(run);
  return out;
}

const cut = (text, list) => { let t = text; for (const w of list) t = t.split(w).join('.'); return t; };

let cache = { src: null, rules: null };
function rulesOf(env) {
  const src = env && env.NAME_RULES;
  if (!src) return null;
  if (cache.src !== src) {
    let r = null;
    try {
      const j = JSON.parse(src);
      const list = (a) => (Array.isArray(a) ? a.map((w) => strip(w).replace(/[^a-z]/g, '')).filter(Boolean) : []);
      const allow = list(j.allow).sort((a, b) => b.length - a.length);
      const strong = list(j.strong);
      const loose = (w) => [...w].map((c) => LOOSE[c] ?? c).join('');
      const allowAll = [...new Set([...allow, ...allow.map(loose)])].sort((a, b) => b.length - a.length);
      const longOnes = (a) => a.filter((w) => w.length >= REV_MIN);
      r = { allow: allowAll, allowC: allowAll.map(collapse), strong, strongC: strong.map(collapse).filter((w) => w.length >= 4),
            revStrong: longOnes(strong), revStrongC: longOnes(strong.map(collapse)), weak: new Set(list(j.weak)) };
    } catch (e) { r = null; }
    cache = { src, rules: r };
  }
  return cache.rules;
}

/** May this name be shown? */
export function nameOk(env, name) {
  const r = rulesOf(env);
  if (!r) return true;
  const weakHit = (w) => r.weak.has(w) || r.weak.has(w.replace(/(.)\1{2,}/g, '$1$1')) || r.weak.has(collapse(w));
  for (const t of readings(name)) {
    const squashed = t.replace(/[^a-z]/g, '');
    // allowed words are cut out first, then what is left is read both ways
    const plain = cut(squashed, r.allow);
    const coll = cut(collapse(squashed), r.allowC);
    if (r.strong.some((w) => plain.includes(w)) || r.strongC.some((w) => coll.includes(w))) return false;
    const bp = cut(backwards(unIng(plain)), r.allow), bc = cut(backwards(unIng(coll)), r.allowC);
    if (r.revStrong.some((w) => bp.includes(w)) || r.revStrongC.some((w) => bc.includes(w))) return false;
    const ws = words(t).map((w) => cut(w, r.allow)).flatMap((w) => w.split('.').filter(Boolean));
    if ([...ws, squashed].some(weakHit)) return false;
    if (ws.some((w) => w.length >= REV_MIN && weakHit(backwards(w)))) return false;
  }
  return true;
}
