#!/usr/bin/env bash
# Runs the iPhone app's UI tests (real taps) in the simulator against the running mock.
#   ios-taps.sh <token> <out dir>
set -euo pipefail
token="$1"; out="$2"
mkdir -p "$out" /tmp/uishots
udid=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries[] | select(.key | test("iOS")) | .value[] | select(.name | test("^iPhone"))] | (map(select(.name | test("Pro$"))) + .)[0].udid')
app=com.au12.tidepool
run=(-project apps/ios/Tidepool.xcodeproj -scheme Tidepool -destination "id=$udid" -derivedDataPath apps/ios/build CODE_SIGNING_ALLOWED=NO)
xcodebuild build-for-testing "${run[@]}" > build.log 2>&1 || { grep -E "error:" build.log; exit 1; }
# A simulator that just started crawls for a while and loses taps: let it settle, with the app run once.
xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl install "$udid" apps/ios/build/Build/Products/Debug-iphonesimulator/Tidepool.app
SIMCTL_CHILD_TP_SERVER=http://localhost:8433 SIMCTL_CHILD_TP_TOKEN="$token" SIMCTL_CHILD_TP_ROUTE=songs xcrun simctl launch "$udid" $app > /dev/null
sleep 60
xcrun simctl terminate "$udid" $app || true
ok=0
TEST_RUNNER_TP_TOKEN="$token" xcodebuild test-without-building "${run[@]}" > build.log 2>&1 || ok=$?
grep -E "error:|Test Case|TEST (EXECUTE )?(SUCCEEDED|FAILED)" build.log || true
# xcodebuild also calls it a success when no test ran.
grep "Test Case .* passed" build.log | grep -qv WarmUp || { echo "No test ran."; ok=1; }
cp /tmp/uishots/*.png "$out/" 2>/dev/null || true
exit $ok
