#!/usr/bin/env bash
# Screenshots of the Mac app, one per page. Used by .github/workflows/screens.yml.
#   mac-shots.sh <app path> <token> <out dir> route...
# Each route starts the app fresh in screenshot mode (apps/mac/.../App/ScreenshotMode.swift), which signs in,
# opens the page and writes its window number; the window is then captured with screencapture. The app's
# own drawing of the window is kept too (mac-<route>-view.png), for runners that can't capture the screen.
set -euo pipefail
app="$1"; token="$2"; out="$(cd "$(dirname "$3")" && pwd)/$(basename "$3")"; shift 3
mkdir -p "$out"
bin="$app/Contents/MacOS/Tidepool"
defaults write com.au12.tidepool NSQuitAlwaysKeepsWindows -bool false || true
for route in "$@"; do
  pkill -x Tidepool 2>/dev/null || true
  sleep 1
  name=$(echo "$route" | tr ':/' '--')
  rm -f /tmp/tp-window
  TP_SERVER=http://localhost:8433 TP_TOKEN="$token" TP_ROUTE="$route" TP_WINDOW_FILE=/tmp/tp-window \
    TP_VIEW_SHOT="$out/mac-$name-view.png" "$bin" > "$out/mac-$name.log" 2>&1 &
  for _ in $(seq 1 30); do [ -s /tmp/tp-window ] && break; sleep 1; done
  sleep 2
  if [ -s /tmp/tp-window ]; then
    screencapture -x -o -l "$(cat /tmp/tp-window)" "$out/mac-$name.png" || screencapture -x "$out/mac-$name.png" || true
  else
    echo "no window for $route"
    screencapture -x "$out/mac-$name.png" || true
  fi
  echo "shot $name"
done
pkill -x Tidepool 2>/dev/null || true
