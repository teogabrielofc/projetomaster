#!/usr/bin/env bash
set -euo pipefail
# Requires Xvnc and VirtualGL in the selected runtime image. Xvnc supplies
# the local X display; VirtualGL renders desktop GL on the physical Intel GPU.
export DISPLAY=:99
export EGL_PLATFORM=x11
export VGL_VERBOSE=1
export ANDROID_EMULATOR_USE_SYSTEM_LIBS=1
unset ANDROID_EGL_ON_EGL
display_pid=
android_pid=
cleanup() {
  if [[ -n "$android_pid" ]]; then kill "$android_pid" 2>/dev/null || true; fi
  if [[ -n "$display_pid" ]]; then kill "$display_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 143' TERM INT
Xvnc :99 -geometry 480x800 -depth 24 -SecurityTypes None \
  -rfbport 5999 -websocketPort 6999 -interface 127.0.0.1 \
  -publicIP 127.0.0.1 -nolisten tcp > "$TMPDIR/xvnc.log" 2>&1 &
display_pid=$!
for display_attempt in {1..100}; do
  if [[ -S /tmp/.X11-unix/X99 ]]; then break; fi
  if ! kill -0 "$display_pid" 2>/dev/null; then
    tail -40 "$TMPDIR/xvnc.log"
    exit 1
  fi
  sleep 0.1
done
if [[ ! -S /tmp/.X11-unix/X99 ]]; then
  printf 'O display X local não ficou pronto.\n' >&2
  exit 1
fi
/opt/VirtualGL/bin/vglrun -d egl "$@" &
android_pid=$!
wait "$android_pid"
