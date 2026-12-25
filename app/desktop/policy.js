// What the desktop app's window may do outside the game. Kept free of
// require('electron') so it can be tested in plain Node (test/policy.test.js).
//
// - Links out open in the system browser only if they are https pages of the
//   project's sites below: nothing the page is given by others (a server's
//   name, a chat line) can make the app open a file, a custom scheme or some
//   other site.
// - Web permissions: only what the game uses (full screen, pointer and
//   keyboard lock, the clipboard for copying text, keeping its storage).
//   Camera, microphone, location, notifications and the rest are refused.

const SITES = [
  'https://armagetronad.org/',
  'https://www.armagetronad.org/',
  'https://forums3.armagetronad.net/',
  'https://wiki.armagetronad.org/',
  'https://viosarcade.xyz/',
];

/** May the app open this URL in the system browser? */
function externalOk(url) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  return SITES.some((s) => u.href.startsWith(s));
}

const PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write', 'persistent-storage']);

/** May the page have this web permission? */
const permissionOk = (permission) => PERMISSIONS.has(String(permission));

module.exports = { externalOk, permissionOk, SITES };
