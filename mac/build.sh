#!/usr/bin/env bash
# Builds "Personal OS.app" from this Swift package.
#
#   ./build.sh            release build into mac/build/Personal OS.app
#   ./build.sh --install  …and copy it to ~/Applications (replacing an older copy)
#   ./build.sh --open     …and open it
#
# The app is signed ad hoc for this Mac. It talks to the Personal OS server in the folder above
# this one (written into Info.plist as POSProjectPath; changeable in Settings › Server).
set -euo pipefail

cd "$(dirname "$0")"
MAC_DIR="$(pwd)"
PROJECT_DIR="$(cd .. && pwd)"
APP="$MAC_DIR/build/Personal OS.app"
VERSION="1.0.0"
BUILD_NUMBER="$(date +%Y%m%d%H%M)"

install=false
open_after=false
for arg in "$@"; do
  case "$arg" in
    --install) install=true ;;
    --open) open_after=true ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

echo "Building the Swift package (release)…"
swift build -c release --product PersonalOS
BIN_DIR="$(swift build -c release --show-bin-path)"

echo "Assembling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN_DIR/PersonalOS" "$APP/Contents/MacOS/PersonalOS"
sed -e "s|__PROJECT_PATH__|$PROJECT_DIR|" -e "s|__VERSION__|$VERSION|" -e "s|__BUILD__|$BUILD_NUMBER|" \
  Resources/Info.plist > "$APP/Contents/Info.plist"
printf 'APPL????' > "$APP/Contents/PkgInfo"

echo "Drawing the icon…"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
swift Scripts/make-icon.swift "$WORK/icon_1024.png"
ICONSET="$WORK/AppIcon.iconset"
mkdir -p "$ICONSET"
for spec in 16:16x16 32:16x16@2x 32:32x32 64:32x32@2x 128:128x128 256:128x128@2x 256:256x256 512:256x256@2x 512:512x512 1024:512x512@2x; do
  px="${spec%%:*}"; name="${spec#*:}"
  sips -z "$px" "$px" "$WORK/icon_1024.png" --out "$ICONSET/icon_$name.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

echo "Signing (ad hoc)…"
codesign --force --sign - --timestamp=none "$APP"

if $install; then
  mkdir -p "$HOME/Applications"
  TARGET="$HOME/Applications/Personal OS.app"
  # Quit a running copy so the new one replaces it cleanly.
  osascript -e 'tell application id "app.personalos.mac" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do pgrep -f "/Personal OS.app/Contents/MacOS/PersonalOS" >/dev/null || break; sleep 0.25; done
  rm -rf "$TARGET"
  cp -R "$APP" "$TARGET"
  APP="$TARGET"
  echo "Installed to $TARGET"
fi

if $open_after; then
  open "$APP"
fi

echo "Done: $APP"
