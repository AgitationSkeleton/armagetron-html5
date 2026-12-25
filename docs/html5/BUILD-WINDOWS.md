# Building on Windows (Git Bash)

The inherited guide ([../development.md](../development.md)) assumes Linux or macOS. These
are the extra steps for building natively on Windows with Git Bash (WSL2 works too, following
the Linux steps).

## 1. A path with no spaces

Make breaks on spaces in the checkout's path. If yours has one, map a drive letter to it.
A junction doesn't help, because Git Bash resolves it back to the real path. `subst` works:

```powershell
subst W: "C:\path with spaces\armagetron-html5"
```

`subst` mappings do not survive a reboot, so run this again after one. Run every build
command from `/w`.

## 2. Toolchain (once)

```sh
cd /w
git clone https://github.com/emscripten-core/emsdk.git deps/emsdk
cmd //c "deps\\emsdk\\emsdk.bat install 6.0.8 && deps\\emsdk\\emsdk.bat activate 6.0.8"
```

## 3. Load the environment (each shell)

```sh
source scripts/html5/env-gitbash.sh
```

`emsdk_env.sh` does not set PATH under Git Bash, so this script does it. It also:
- puts the Visual Studio Build Tools CMake and Ninja first (an MSYS `cmake` misreads
  drive-letter paths);
- adds a `python3` shim that runs emsdk's Python (the devkitPro MSYS Python has no XML parser,
  which `batch/make/sortresources.py` needs).

## 4. libxml2 (once)

```sh
bash scripts/html5/build-libxml2-windows.sh
```

This replaces `deps/build-libxml2.sh`, whose autotools `emconfigure` route fails under Git Bash
(the compiler path is passed with backslashes that the shell drops). It builds the same
libxml2 2.12.10 with CMake into the same `deps/build/libxml2-install/`.

## 5. Build and run

```sh
npm ci --prefix web
(cd bridge && npm ci)
make -f web/Makefile client -j6            # -> web/dist-m1/
python3 -m http.server 8000 --directory web/dist-m1
(cd bridge && node relay.mjs --port 8010)  # in another shell
# http://localhost:8000/armagetronad.html?bridge=ws://127.0.0.1:8010
```

## Checking a server

```sh
node scripts/html5/probe-server.mjs play.viosarcade.xyz:4534
```

It sends a small-server-info request over UDP and reports whether the server answers.
