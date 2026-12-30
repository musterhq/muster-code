#!/usr/bin/env bash
# The Windows portable zip, made the same way in release (agent-app-release.yml) and in Windows CI
# (agent-app-cross-platform.yml). electron-builder builds only the NSIS installer there: its zip target would compress at
# `compression: maximum` too (the setting is per platform), which took most of a 15-minute packaging step (#1219).
# Same name and layout the zip target produced: the contents of win-unpacked at the archive root, at normal compression.
# Run from packages/agent-app after `electron-builder --win -c.win.target=nsis`.
set -euo pipefail
VERSION="$(node -p "require('./package.json').version")"
ZIP="$PWD/release-dist/Muster-Agent-${VERSION}-win-x64.zip"
rm -f "$ZIP"
(cd release-dist/win-unpacked && 7z a -tzip -mx=5 -mmt=on "$ZIP" . >/dev/null)
ls -l "$ZIP"
