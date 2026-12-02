#!/usr/bin/env bash
# Puts the app just built (pnpm dist) in /Applications, where the Dock and trail:// find it. The build
# folder is emptied on every build, so nothing should point there. A running Trail keeps running;
# quit and reopen it to get the new one.
set -euo pipefail
cd "$(dirname "$0")/.."
# electron-builder puts an Apple silicon build in mac-arm64 and an Intel one in mac.
if [ "$(uname -m)" = arm64 ]; then built="$PWD/release/mac-arm64/Trail.app"; else built="$PWD/release/mac/Trail.app"; fi
[ -d "$built" ] || { echo "No $built. Run pnpm dist first." >&2; exit 1; }
next="/Applications/.Trail.app.next"
rm -rf "$next"
ditto "$built" "$next"
rm -rf /Applications/Trail.app
mv "$next" /Applications/Trail.app
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
"$lsregister" -u "$built" || true
"$lsregister" -f /Applications/Trail.app
echo "Installed /Applications/Trail.app. Quit and reopen Trail to use it."
