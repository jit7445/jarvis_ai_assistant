#!/usr/bin/env bash
# Builds jarvis-dictate, the helper behind the "Apple, on this Mac" live typing engine.
# macOS reads the speech permission text from an Info.plist embedded in the binary.
# It is installed outside Desktop and Documents: the helper answers to macOS for itself, so a
# copy inside a protected folder would first need its own permission to read that folder.
# Each rebuild is a new app to macOS, which asks for speech permission again.
set -euo pipefail
cd "$(dirname "$0")"
DEST="${JARVIS_DICTATE_HELPER:-$HOME/Library/Application Support/Jarvis/bin/jarvis-dictate}"
BUILD="$(mktemp -d)"
trap 'rm -r "$BUILD"' EXIT
swiftc -O main.swift -o "$BUILD/jarvis-dictate" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
mkdir -p "$(dirname "$DEST")"
mv "$BUILD/jarvis-dictate" "$DEST"
echo "Installed $DEST"
