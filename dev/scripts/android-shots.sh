#!/usr/bin/env bash
# Screenshots of the Android app in the emulator, one per page. Used by .github/workflows/screens.yml.
#   android-shots.sh <apk> <token> <out dir> route...
set -euo pipefail
apk="$1"; token="$2"; out="$3"; shift 3
mkdir -p "$out"
pkg=app.tidepool.android
adb install -r "$apk"
adb shell pm grant $pkg android.permission.POST_NOTIFICATIONS || true
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell cmd uimode night yes || true
# The emulator's launcher sometimes hangs on a busy runner: no "isn't responding" box over the app.
adb shell settings put global hide_error_dialogs 1
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null || true
adb shell am force-stop com.google.android.apps.nexuslauncher || true
for route in "$@"; do
  # Not a page: real taps through the Playlists sheet.
  if [ "$route" = taps ]; then python3 "$(dirname "$0")/android-taps.py" "$token" "$out"; continue; fi
  adb shell am force-stop $pkg
  adb shell am start -W -n $pkg/.MainActivity --es tp_server http://10.0.2.2:8433 --es tp_token "$token" --es tp_route "$route" > /dev/null
  sleep 10
  name=$(echo "$route" | tr ':/' '--')
  adb exec-out screencap -p > "$out/android-$name.png"
  echo "shot $name"
done
