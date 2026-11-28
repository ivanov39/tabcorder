#!/usr/bin/env bash
# Builds the ZIP package for the Chrome Web Store: dist/tabcorder-<version>.zip
# Only the files the extension needs at runtime are included.
set -euo pipefail

cd "$(dirname "$0")"

FILES=(
  manifest.json
  background.js
  offscreen.html offscreen.js
  popup.html popup.js
  permission.html permission.js
  i18n.js
  _locales
  icons
)

VERSION="$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")"
OUT="dist/tabcorder-$VERSION.zip"

mkdir -p dist
rm -f "$OUT"
zip -r -q -X "$OUT" "${FILES[@]}" -x '*.DS_Store'

echo "$OUT"
unzip -l "$OUT"
