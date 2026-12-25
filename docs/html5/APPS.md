# App builds: Android APK and desktop app

The web client (`web/dist-m1/`) wrapped as two apps:

| target | technology | folder | output |
|---|---|---|---|
| Android | Capacitor 8 (WebView) | `app/mobile/` | `app/dist/android/*.apk` |
| Windows, macOS, Linux | Electron 38 + electron-builder 26 | `app/desktop/` | `app/dist/desktop/` |

Both carry the game's files inside the app, so local games work with no connection. App id
`xyz.viosarcade.armagetronhtml5`, name `Armagetron_HTML5`.

Everything built or staged (`app/build/`, `app/dist/`, `node_modules/`) is gitignored, as is
`app/signing.local.json`.

## Toolchain

- Node 22+.
- Android: JDK 21 and the Android SDK, platform 36 and build-tools 36. The build script finds
  them through `JAVA_HOME` / `ANDROID_HOME` (on Windows also the default install folders).
  Gradle comes through the wrapper.
- On Windows, build from a path with no spaces (docs/html5/BUILD-WINDOWS.md).

## Step 1: stage the web client

```
node app/tools/stage-web.mjs [--from=DIR] [--relay=wss://relay.example/]
```

This copies `web/dist-m1/` to `app/build/web/`, leaving out `sw.js` because the apps
already carry their files and the service worker cannot register under `app://` anyway. It
also writes an `index.html` that forwards to `armagetronad.html`. First it checks the four
game files against the SHA-256 hashes in `sw.js`, so a dist that is in the middle of a
rebuild is refused.

**The relay.** Passing `--relay` (or setting `ARMAGETRON_RELAY_URL`) bakes `?bridge=<url>` into
`index.html`. Without it, the shell uses its default relay (`defaultRelay` in
`web/page/shell-ui.js`). Only plain `http://localhost` (a local test server) uses a relay on the
same machine, `ws://127.0.0.1:8010`.

## Desktop (Electron)

```
node app/tools/stage-web.mjs
cd app/desktop
npm install
npm test                 # policy and LAN checks in plain Node
npm start                # runs from app/build/web
npm run dist             # installer + zip for this OS into app/dist/desktop/
npm run dist:dir         # unpacked app only (quick)
```

- The files are served as `app://game/...`. There is no menu bar, so every key goes to the
  game. F11 toggles full screen. Links open in the system browser, but only for the https sites
  listed in `app/desktop/policy.js`. Web permissions are limited to full screen, pointer and
  keyboard lock, the clipboard and persistent storage.
- `lan-udp.js` gives the page direct UDP for local games (no relay): discovery by broadcast on
  port 4539, games on 4534.
- `--smoke[=SECONDS]` runs the app with its window never shown and sound muted. The page's
  console goes to stdout, and the exit code is 1 if the page fails to load.
- The build is unsigned. Windows signing turns on with `WIN_CSC_LINK` + `WIN_CSC_KEY_PASSWORD`.
- The icon is `icon-512.png` from the web build.

## Android (Capacitor)

```
cd app/mobile
npm install
node ../tools/build-android.mjs [--version=x.y.z] [--code=N] [--debug-only] [--relay=wss://...]
```

The script stages the web client, runs `cap sync android`, and runs
`gradlew assembleDebug assembleRelease`. It copies the results to
`app/dist/android/Armagetron_HTML5-<version>-android.apk` (release, signed) and
`...-android-debug.apk`.

- `capacitor.config.json` takes its `webDir` straight from `../build/web`.
- `MainActivity.java`: immersive full screen, screen kept on, gamepad events focus the
  WebView. The orientation follows the phone (the page has a portrait and a landscape
  layout) unless Settings > Touch > Layout picks one; the page passes it to
  `AAOrientation.lock`, which the app keeps for the next start.
- `LocalBluetooth.java` is window.AABluetooth, the Bluetooth half of local games
  (docs/html5/SHELL.md, "Local games"). It asks for the Bluetooth permissions when first
  used (`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`, `BLUETOOTH_ADVERTISE`; location on Android
  11 and older, for discovery).
- `LocalUdp.java` is window.AALanUdp, the same direct UDP as the desktop app.
- Launcher icons and splash screens are generated from the web icons by
  `python app/tools/make-android-icons.py` (needs Pillow; its outputs are committed).

### Signing

`app/mobile/android/app/build.gradle` reads the release key from the environment:

```
ARMAGETRON_KEYSTORE            path of the .jks
ARMAGETRON_KEYSTORE_PASSWORD
ARMAGETRON_KEY_ALIAS
ARMAGETRON_KEY_PASSWORD
```

If `ARMAGETRON_KEYSTORE` is unset, `build-android.mjs` reads a gitignored
`app/signing.local.json`:

```json
{ "keystore": "/path/to/release.jks", "alias": "...", "storePassword": "...", "keyPassword": "..." }
```

(or `"notes": "/path/to/notes.txt"`, a text file with `Key alias:`, `Keystore password:` and
`Key password:` lines). The values go only into Gradle's environment and are never printed.
Without a key, the release APK is built unsigned (`...-android-unsigned.apk`). Check an APK
with `apksigner verify --print-certs <apk>`.

Every update must be signed with the same key, or it will not install over the app.

### Updates

The app does not update itself. A sideloaded APK installs over the old one when it is signed
with the same key and has a `versionCode` (`--code`) at least as high. `--code` defaults to the
commit's time in minutes since 2020, so every new commit installs as an update. iPhones use the
website instead (Safari > Share > Add to Home Screen).

## Releases on GitHub

`.github/workflows/release.yml` runs on a `v*` tag: it builds the web client, the desktop app
on Windows, macOS and Linux, and the APK, and publishes them as one release. The APK is signed
when the repository has these secrets: `ARMAGETRON_KEYSTORE_BASE64` (the `.jks`,
base64-encoded), `ARMAGETRON_KEYSTORE_PASSWORD`, `ARMAGETRON_KEY_ALIAS` and
`ARMAGETRON_KEY_PASSWORD`. Without them it publishes a debug build.

## Relay origins (`BRIDGE_ORIGINS`)

Each shell sends its own `Origin` when the page dials the relay. For online play from the
apps, the relay's `BRIDGE_ORIGINS` must list them:

| shell | Origin |
|---|---|
| Android (Capacitor 8, `androidScheme` https by default) | `https://localhost` |
| Desktop (Electron, `app://game/`) | `app://game` |
| Website | its own origin, e.g. `https://game.example.com` |

For example: `BRIDGE_ORIGINS=https://game.example.com,https://localhost,app://game`. These
origins can be spoofed by any non-browser program, like any Origin (bridge/README.md, "Who may
connect"), so the relay's rate limits still apply.
