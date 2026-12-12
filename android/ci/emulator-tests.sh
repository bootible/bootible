#!/usr/bin/env bash
# The emulator tests, run inside reactivecircus/android-emulator-runner from
# android/: first on one display, then with a second display added.
#
# The second display is an overlay display (Settings > Developer options >
# Simulate secondary displays): framework code that Android lists as a
# Presentation display, so it needs nothing from the emulator itself.
set -euo pipefail

DUAL=dev.bootible.android.DualScreenTest

echo "::group::One display"
adb shell settings delete global overlay_display_devices || true
gradle connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.notClass="$DUAL"
mkdir -p build-reports/single
cp -r app/build/reports/androidTests/connected build-reports/single/ || true
echo "::endgroup::"

echo "::group::Two displays"
adb shell settings put global overlay_display_devices 1240x1080/240
for _ in $(seq 1 30); do
  if adb shell dumpsys display | grep -q 'type OVERLAY.*FLAG_PRESENTATION'; then break; fi
  sleep 1
done
if ! adb shell dumpsys display | grep -q 'type OVERLAY.*FLAG_PRESENTATION'; then
  echo "No second display appeared"
  adb shell dumpsys display | grep -i 'DisplayDeviceInfo' || true
  exit 1
fi
adb shell dumpsys display | grep 'DisplayDeviceInfo' || true
gradle connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class="$DUAL"
mkdir -p build-reports/dual
cp -r app/build/reports/androidTests/connected build-reports/dual/ || true
adb shell settings delete global overlay_display_devices
echo "::endgroup::"
