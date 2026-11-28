#!/usr/bin/env bash
# Renders the Chrome Web Store screenshots (1280x800, en and ru) and the small
# promo tile (440x280) with headless Chrome.
#
# Usage: screenshots/build.sh
# Env:   CHROME — browser binary (default: google-chrome), PORT — local server port.
set -euo pipefail

CHROME="${CHROME:-google-chrome}"
PORT="${PORT:-8765}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/screenshots"
PROFILE="$(mktemp -d)"

# The scene loads popup.html and the locale files with fetch(), which needs HTTP.
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true; rm -rf "$PROFILE"' EXIT
sleep 1

shoot() { # <width> <height> <output file> <url path>
  "$CHROME" --headless=new --user-data-dir="$PROFILE" --hide-scrollbars \
    --force-device-scale-factor=1 --window-size="$1,$2" \
    --virtual-time-budget=5000 --screenshot="$3" \
    "http://127.0.0.1:$PORT/screenshots/$4" >/dev/null 2>&1
  echo "  $3"
}

for lang in en ru; do
  mkdir -p "$OUT/$lang"
  for shot in 1 2 3 4 5; do
    shoot 1280 800 "$OUT/$lang/screenshot-$shot.png" "scene.html?shot=$shot&lang=$lang"
  done
done

shoot 440 280 "$OUT/promo-440x280.png" "promo.html"
