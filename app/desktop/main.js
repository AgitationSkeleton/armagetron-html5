// Armagetron_HTML5 for desktop (Electron): the web client from files that come
// with the app, in a window of its own, with no browser around it. Modelled on
// ShareDoom's desktop client.
//
// - The game's files are served as app://game/... (a scheme of the app's own: a
//   page from file:// may not fetch its .wasm and .data). app://game is also
//   the page's Origin when it dials the relay, so the relay's BRIDGE_ORIGINS
//   must list it for online play (docs/html5/APPS.md).
// - No menu bar and so no browser shortcuts (Ctrl+W, Ctrl+R...): every key goes
//   to the game. F11 toggles full screen. Links open in the system browser.
//
// Switches:
//   --site=DIR          serve another folder (default: the packaged game, or
//                       app/build/web when run with `npm start`)
//   --smoke[=SECONDS]   for tests: the window is never shown, sound is muted,
//                       the page's console goes to stdout, and the app quits
//                       after SECONDS (default 20); exit code 1 if the page
//                       failed to load
//   --user-data=DIR     keep settings in DIR (tests)

const { app, BrowserWindow, protocol, net, shell, Menu, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { externalOk, permissionOk } = require('./policy');

const arg = (name) => {
  const a = process.argv.find((x) => x === name || x.startsWith(name + '='));
  return a === undefined ? null : a.slice(name.length + 1);
};
const smokeArg = arg('--smoke');
const SMOKE = smokeArg !== null;
const SMOKE_SECONDS = SMOKE && smokeArg ? Number(smokeArg) || 20 : 20;

if (arg('--user-data')) app.setPath('userData', path.resolve(arg('--user-data')));

const GAME = path.resolve(arg('--site')
  || (app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..', 'build', 'web')));

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const TYPES = {
  '.wasm': 'application/wasm', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.data': 'application/octet-stream', '.json': 'application/json', '.html': 'text/html',
};

function serveGame() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'game') return new Response('not found', { status: 404 });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(GAME, rel));
    if (!file.startsWith(GAME + path.sep)) return new Response('not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type || !res.ok) return res;
    return new Response(res.body, { status: res.status, headers: { 'content-type': type } });
  });
}

let win = null;

function windowIcon() {
  const own = path.join(GAME, 'icon-512.png');
  return fs.existsSync(own) ? own : undefined;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    show: false,
    backgroundColor: '#111111',
    title: 'Armagetron_HTML5',
    icon: windowIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: !SMOKE,           // a hidden test window keeps running
    },
  });
  Menu.setApplicationMenu(null);
  const wc = win.webContents;
  if (SMOKE) {
    wc.setAudioMuted(true);
    let failed = false;
    wc.on('console-message', (e) => console.log('[page] ' + (e.message ?? '')));
    wc.on('did-fail-load', (_e, code, desc, url) => { failed = true; console.log(`[smoke] load failed ${code} ${desc} ${url}`); });
    wc.on('render-process-gone', (_e, d) => { failed = true; console.log('[smoke] renderer gone: ' + d.reason); });
    setTimeout(async () => {
      try {
        const info = await wc.executeJavaScript('JSON.stringify({ url: location.href, title: document.title, canvas: !!document.querySelector("canvas"), app: !!window.armagetronApp })');
        console.log('[smoke] ' + info);
      } catch (e) { failed = true; console.log('[smoke] page did not answer: ' + e); }
      app.exit(failed ? 1 : 0);
    }, SMOKE_SECONDS * 1000);
  } else {
    win.once('ready-to-show', () => win.show());
  }
  wc.loadURL('app://game/index.html');

  wc.setWindowOpenHandler(({ url }) => {
    if (externalOk(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (url.startsWith('app://game/')) return;
    e.preventDefault();
    if (externalOk(url)) shell.openExternal(url);
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.session.setPermissionRequestHandler((_wc, permission, callback) => callback(permissionOk(permission)));
  wc.session.setPermissionCheckHandler((_wc, permission) => permissionOk(permission));

  // Every key is the game's: no menu, so no menu shortcuts.
  wc.setIgnoreMenuShortcuts(true);
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
  const fsChanged = () => { if (!wc.isDestroyed()) wc.send('fullscreen', win.isFullScreen()); };
  win.on('enter-full-screen', fsChanged);
  win.on('leave-full-screen', fsChanged);
  wc.on('enter-html-full-screen', fsChanged);
  wc.on('leave-html-full-screen', fsChanged);
}

ipcMain.on('app-version', (event) => { event.returnValue = app.getVersion(); });
ipcMain.on('is-fullscreen', (event) => { event.returnValue = !!win && win.isFullScreen(); });
ipcMain.on('set-fullscreen', (_event, on) => { if (win) win.setFullScreen(!!on); });

// Local games on the Wi-Fi with no relay (lan-udp.js, web/page/lan.js).
const { LanUdp } = require('./lan-udp.js');
const lanUdp = new LanUdp((ev, a, b) => { if (win && !win.webContents.isDestroyed()) win.webContents.send('lan-udp', ev, a, b); });
const LAN_CALLS = new Set(['host', 'scan', 'join', 'send', 'players', 'stop']);
ipcMain.on('lan-udp', (_event, method, args) => {
  if (LAN_CALLS.has(method) && Array.isArray(args)) lanUdp[method](...args.slice(0, 3).map(String));
});
app.on('before-quit', () => lanUdp.stop());

// One window: a second start brings the first back.
if (!app.requestSingleInstanceLock() && !SMOKE) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    if (!fs.existsSync(path.join(GAME, 'index.html'))) {
      console.error(`no game at ${GAME}: run app/tools/stage-web.mjs first`);
      app.exit(1);
      return;
    }
    serveGame();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => app.quit());
}
