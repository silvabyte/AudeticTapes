#!/usr/bin/env bash
# Builds the iOS shell and runs it in the iOS Simulator, unsigned. Run on a
# Mac with Xcode; no Apple Developer account needed.
#
#   scripts/ios-sim.sh                      # newest iPhone simulator
#   SIMULATOR="iPhone 17" scripts/ios-sim.sh
#   OPEN_URL="audetic-tapes://explore" scripts/ios-sim.sh  # iOS asks "Open in
#                                                         # Audetic Tapes?" first
#   SCREENSHOT=out.png scripts/ios-sim.sh   # what CI uploads
set -euo pipefail

cd "$(dirname "$0")/.."

bun install --frozen-lockfile
bun run build
bunx cap sync ios

# The newest runtime's highest-numbered iPhone ("iPhone 17" over "iPhone SE").
device_name="${SIMULATOR:-$(xcrun simctl list devices available -j |
  bun -e 'const j = await Bun.stdin.json();
    const rank = (name) => Number(name.match(/^iPhone (\d+)/)?.[1] ?? 0);
    const names = Object.entries(j.devices)
      .filter(([runtime]) => runtime.includes("iOS"))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .flatMap(([, ds]) => ds.map((d) => d.name))
      .filter((n) => n.startsWith("iPhone"));
    const best = names.reduce((top, n) => (rank(n) >= rank(top) ? n : top), names[0] ?? "");
    console.log(best)')}"
if [ -z "$device_name" ]; then
  echo "No iPhone simulator found. Install one in Xcode > Settings > Components." >&2
  exit 1
fi
echo "Simulator: $device_name"

(
  cd ios/App
  xcodebuild \
    -project App.xcodeproj \
    -scheme App \
    -configuration Debug \
    -sdk iphonesimulator \
    -destination "platform=iOS Simulator,name=$device_name" \
    -derivedDataPath build \
    CODE_SIGNING_ALLOWED=NO \
    build | (command -v xcbeautify >/dev/null && xcbeautify || cat)
)

app=ios/App/build/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl boot "$device_name" 2>/dev/null || true
xcrun simctl bootstatus "$device_name" -b
open -a Simulator || true
xcrun simctl install "$device_name" "$app"
xcrun simctl launch "$device_name" link.audetic.tapes

if [ -n "${OPEN_URL:-}" ]; then
  sleep 3
  xcrun simctl openurl "$device_name" "$OPEN_URL"
fi

if [ -n "${SCREENSHOT:-}" ]; then
  sleep 8
  xcrun simctl io "$device_name" screenshot "$SCREENSHOT"
  echo "Screenshot: $SCREENSHOT"
fi
