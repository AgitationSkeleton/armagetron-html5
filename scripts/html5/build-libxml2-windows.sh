#!/usr/bin/env bash
# Windows (Git Bash) replacement for deps/build-libxml2.sh.
# emconfigure + autotools breaks under Git Bash (CC becomes a Windows path whose
# backslashes the shell eats), so build the same libxml2 2.12 with CMake + Ninja.
# Output layout matches the original: deps/build/libxml2-install/{include/libxml2,lib/libxml2.a}.
# Run from the repo root after: source scripts/html5/env-gitbash.sh
set -euo pipefail
VERSION="${LIBXML2_VERSION:-2.12.10}"
SERIES="${VERSION%.*}"
BUILD="$PWD/deps/build"
SRC="$BUILD/libxml2-$VERSION"
PREFIX="$BUILD/libxml2-install"
command -v emcmake >/dev/null || { echo "emsdk env not sourced" >&2; exit 1; }
mkdir -p "$BUILD"
if [ ! -d "$SRC" ]; then
  [ -f "$BUILD/libxml2-$VERSION.tar.xz" ] || curl -fL \
    "https://download.gnome.org/sources/libxml2/$SERIES/libxml2-$VERSION.tar.xz" \
    -o "$BUILD/libxml2-$VERSION.tar.xz"
  tar -xf "$BUILD/libxml2-$VERSION.tar.xz" -C "$BUILD"
fi
emcmake cmake -S "$SRC" -B "$BUILD/libxml2-cmake" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" \
  -DBUILD_SHARED_LIBS=OFF \
  -DLIBXML2_WITH_PYTHON=OFF -DLIBXML2_WITH_THREADS=OFF -DLIBXML2_WITH_ZLIB=OFF \
  -DLIBXML2_WITH_LZMA=OFF -DLIBXML2_WITH_MODULES=OFF -DLIBXML2_WITH_HTTP=ON \
  -DLIBXML2_WITH_ICU=OFF -DLIBXML2_WITH_PROGRAMS=OFF -DLIBXML2_WITH_TESTS=OFF
cmake --build "$BUILD/libxml2-cmake"
cmake --install "$BUILD/libxml2-cmake"
echo "OK: $PREFIX/lib/libxml2.a"
