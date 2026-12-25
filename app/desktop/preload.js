// What the desktop app tells the game's page (window.armagetronApp): that it
// is the app, its version, and its window's full screen.
const { contextBridge, ipcRenderer } = require('electron');

const fsListeners = [];
ipcRenderer.on('fullscreen', (_event, on) => { for (const f of fsListeners) f(on); });

contextBridge.exposeInMainWorld('armagetronApp', {
  platform: 'desktop',
  version: ipcRenderer.sendSync('app-version'),
  isFullScreen: () => ipcRenderer.sendSync('is-fullscreen'),
  setFullScreen: (on) => ipcRenderer.send('set-fullscreen', !!on),
  onFullScreenChange(f) { fsListeners.push(f); },
});

// Local games on the Wi-Fi with no relay (lan-udp.js in the main process).
const lanListeners = [];
ipcRenderer.on('lan-udp', (_event, ev, a, b) => { for (const f of lanListeners) f(ev, a, b); });
const lanCall = (method, ...args) => ipcRenderer.send('lan-udp', method, args);
contextBridge.exposeInMainWorld('AALanUdp', {
  available: () => true,
  host: (name) => lanCall('host', name),
  scan: () => lanCall('scan'),
  join: () => lanCall('join'),
  send: (ip, port, base64) => lanCall('send', ip, port, base64),
  players: (n) => lanCall('players', n),
  stop: () => lanCall('stop'),
  onEvent(f) { if (typeof f === 'function') lanListeners.push(f); },
});
