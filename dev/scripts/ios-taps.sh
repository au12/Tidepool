#!/usr/bin/env bash
# Runs the iPhone app's UI tests (real taps) in the simulator against the running mock.
#   ios-taps.sh <token> <out dir>
set -euo pipefail
token="$1"; out="$2"
mkdir -p "$out" /tmp/uishots
: > /tmp/uishots/trace.txt
udid=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries[] | select(.key | test("iOS")) | .value[] | select(.name | test("^iPhone"))] | (map(select(.name | test("Pro$"))) + .)[0].udid')
ok=0
TEST_RUNNER_TP_TOKEN="$token" xcodebuild test -project apps/ios/Tidepool.xcodeproj -scheme Tidepool -destination "id=$udid" \
  -derivedDataPath apps/ios/build CODE_SIGNING_ALLOWED=NO > build.log 2>&1 || ok=$?
grep -E "error:|Test Case|TEST (SUCCEEDED|FAILED)" build.log || true
cat /tmp/uishots/trace.txt || true
cp /tmp/uishots/*.png "$out/" 2>/dev/null || true
exit $ok
