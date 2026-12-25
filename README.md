<p align="center"><img src="docs/media/logo.png" alt="Armagetron HTML5" width="640"></p>

<p align="center"><b><a href="https://tron.viosarcade.xyz">Play in your browser</a></b> &middot; <a href="https://github.com/AgitationSkeleton/armagetron-html5/releases/latest">Download for Windows, macOS, Linux and Android</a></p>

Armagetron HTML5 is the real [Armagetron Advanced](https://www.armagetronad.org) engine (0.2.9) compiled to WebAssembly, with its own menus, touch and gamepad controls, and an early-80s film-style look. It plays offline against bots, with friends on the same Wi-Fi or Bluetooth, in split screen, and online on real Armagetron servers through a small WebSocket-to-UDP relay.

![A deathmatch against bots](docs/media/action-1.jpg)

| | |
|---|---|
| ![Main menu](docs/media/menu.png) | ![Spectator camera](docs/media/spectator.jpg) |
| ![Split screen](docs/media/split.jpg) | ![On a phone](docs/media/phone.jpg) |

## Features

- **Deathmatch and Classic** against bots, with respawn and kill limits (sty+ct-style settings).
- **Online play** on Vio's Arcade, a real Armagetron server, from the browser.
- **Local games**: host or join over Wi-Fi (direct UDP in the apps, no relay needed) or Bluetooth (Android app).
- **Split screen** for 2 to 4 players, each with keys or a gamepad, a colour and a name.
- **Film look** (default) or the stock Armagetron look, a minimap, a simplified HUD, first-person and zoomable cameras.
- **Screensaver**: bots duel round after round under an automatic camera that cuts between chase, side, low and high shots.
- **Phones and tablets**: landscape touch controls; installable from Safari (Share > Add to Home Screen) or Chrome.

## Controls

| | Keyboard | Gamepad |
|---|---|---|
| Turn | Left / Right or A / D | D-pad, left stick or shoulder buttons |
| Brake | Down or S | A, right trigger or D-pad down |
| Glance | Q / E | Right stick (B looks back) |
| First / third person | Middle mouse button | X or right stick click |
| Zoom | Mouse wheel | Right stick up / down |
| Minimap | M | |
| Chat | T | |
| Menu | Esc | Start |

The classic Armagetron menus are still there (classic menus, on the main screen), and work with the mouse and touch.

## Downloads

Each [release](https://github.com/AgitationSkeleton/armagetron-html5/releases/latest) has:

| Platform | File |
|---|---|
| Windows 10 / 11 | `...-win-x64.exe` (installer) or `...-win-x64.zip` (portable: unzip, run `Armagetron_HTML5.exe`) |
| macOS | `...-mac-universal.dmg` or `.zip` (first launch: right-click > Open) |
| Linux | `...-linux-x86_64.AppImage` (make it executable) or `.deb` |
| Android | `...-android.apk` |
| iPhone / iPad | Open the website in Safari, then Share > Add to Home Screen |

## Building

The web client needs [Emscripten](https://emscripten.org) 6.0.8 and a POSIX shell (Linux, macOS, or Git Bash on Windows):

```sh
git clone https://github.com/emscripten-core/emsdk.git deps/emsdk
(cd deps/emsdk && ./emsdk install 6.0.8 && ./emsdk activate 6.0.8)
source deps/emsdk/emsdk_env.sh
bash deps/build-libxml2.sh
make -f web/Makefile client -j8          # -> web/dist-m1/
```

Serve `web/dist-m1/` with any static web server and open `armagetronad.html`, for example `python3 -m http.server -d web/dist-m1 8000`. Windows notes are in [docs/html5/BUILD-WINDOWS.md](docs/html5/BUILD-WINDOWS.md).

Apps, after the web client is built ([docs/html5/APPS.md](docs/html5/APPS.md)):

```sh
node app/tools/stage-web.mjs                                 # copies the game into app/build/web
(cd app/desktop && npm ci && npm run dist)                   # desktop app for this OS -> app/dist/desktop
(cd app/mobile && npm ci) && node app/tools/build-android.mjs --debug-only   # needs JDK 21 + Android SDK
```

Tests: `node --test 'web/test/*.test.mjs'`, `cd bridge && npm test`, `cd app/desktop && npm test`.

## Self-hosting

### The page

`web/dist-m1/` is a static site: put it on any web host (it needs HTTPS for phones to install it). The shell's defaults are at the top of [web/page/shell-ui.js](web/page/shell-ui.js): `VIOS` (the server on the main menu) and `PUBLIC_RELAY` / `defaultRelay` (the relay). The classic menus' server is `WEB_HOME_SERVER` / `WEB_HOME_NAME` in [src/tron/gServerFavorites.cpp](src/tron/gServerFavorites.cpp). Players can also pick a relay under Settings > Relay, or with `?bridge=wss://...` in the page address.

### The relay

Browsers can't send UDP, so online play goes through [bridge/relay.mjs](bridge/relay.mjs), a Node.js WebSocket-to-UDP relay. The public relay only carries players to Vio's Arcade; to play on your own server, run your own relay:

```sh
cd bridge && npm ci --omit=dev
BRIDGE_HOST=0.0.0.0 PORT=8010 \
BRIDGE_ORIGINS=https://game.example.com,app://game,https://localhost \
BRIDGE_ALLOW_SERVERS=game.example.com:4534 \
node relay.mjs
```

- `BRIDGE_ORIGINS`: the pages (and apps: `app://game` desktop, `https://localhost` Android) allowed to connect.
- `BRIDGE_ALLOW_SERVERS`: the only servers the relay sends to. Every player reaches a server from the relay's one address, so keep this to servers you run; a ban of that address elsewhere would lock out everyone on the relay.
- Put it behind TLS (`wss://`): a reverse proxy, or a Cloudflare Tunnel. On Windows, [bridge/deploy-windows](bridge/deploy-windows) sets up the relay, pm2 and a Cloudflare Tunnel in one script. A [Dockerfile](bridge/Dockerfile) is included too.

More options (tokens, rate limits, blocking, map downloads) are in [bridge/README.md](bridge/README.md).

### Local games

Wi-Fi games in a browser use the relay's `/lobby` only to introduce the two players, then talk directly over WebRTC. The desktop and Android apps find each other on the local network with UDP broadcast and need no relay at all.

## Credits

- [Armagetron Advanced](https://www.armagetronad.org) by Manuel Moos and the Armagetron Advanced team.
- Built on [armagetronad-web](https://github.com/escapedcat/armagetronad-web), the Emscripten port and relay this project started from.
- sty+ct settings after the Armagetron sty+ct branch.

## License

GPL-2.0-or-later, the same as Armagetron Advanced. See [COPYING.txt](COPYING.txt).
