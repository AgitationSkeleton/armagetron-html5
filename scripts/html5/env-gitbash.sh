# Load the repo-local emsdk into a Git Bash shell on Windows.
# Usage, from the repo root (through a path with no spaces, see docs/html5/BUILD-WINDOWS.md):
#   source scripts/html5/env-gitbash.sh
# emsdk_env.sh does not set PATH under Git Bash, so this does it by hand.
_E="$(pwd)/deps/emsdk"
export EMSDK="$_E"
export EM_CONFIG="$_E/.emscripten"
export EMSDK_NODE="$(ls -d "$_E"/node/* | head -1)/node.exe"
export EMSDK_PYTHON="$(ls -d "$_E"/python/* | head -1)/python.exe"
export PATH="$_E:$_E/upstream/emscripten:$(dirname "$EMSDK_NODE"):$(dirname "$EMSDK_PYTHON"):$PATH"
unset _E
# An MSYS cmake (devkitPro) misreads drive-letter paths; use the native Windows CMake + Ninja.
_VSCM="/c/BuildTools/Common7/IDE/CommonExtensions/Microsoft/CMake"
[ -x "$_VSCM/CMake/bin/cmake.exe" ] && export PATH="$_VSCM/CMake/bin:$_VSCM/Ninja:$PATH"
unset _VSCM
# python3 shim (emsdk's Python has expat; devkitPro's does not).
export PATH="$(pwd)/scripts/html5/bin:$PATH"
