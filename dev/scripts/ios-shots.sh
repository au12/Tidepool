#!/usr/bin/env bash
# Screenshots of the iPhone app in the simulator, one per page. Used by .github/workflows/screens.yml.
#   ios-shots.sh <app path> <token> <out dir> route...
set -euo pipefail
app="$1"; token="$2"; out="$3"; shift 3
mkdir -p "$out"
udid=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries[] | select(.key | test("iOS")) | .value[] | select(.name | test("^iPhone"))] | (map(select(.name | test("Pro$"))) + .)[0].udid')
echo "Simulator $udid"
xcrun simctl boot "$udid" || true
xcrun simctl bootstatus "$udid" -b
xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true
xcrun simctl install "$udid" "$app"
for route in "$@"; do
  xcrun simctl terminate "$udid" com.au12.tidepool 2>/dev/null || true
  SIMCTL_CHILD_TP_SERVER=http://localhost:8433 SIMCTL_CHILD_TP_TOKEN="$token" SIMCTL_CHILD_TP_ROUTE="$route" \
    xcrun simctl launch "$udid" com.au12.tidepool > /dev/null
  sleep 9
  # "playing" starts music after signing in; give it time so the shot shows what happens once it plays.
  if [ "$route" = playing ]; then sleep 15; fi
  name=$(echo "$route" | tr ':/' '--')
  xcrun simctl io "$udid" screenshot "$out/ios-$name.png" > /dev/null
  echo "shot $name"
done
