#!/bin/sh
# Hanjip for macOS / Linux (experimental). On Windows, double-click the Start bat file instead.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then echo "Hanjip needs Node.js 22 or newer: https://nodejs.org"; exit 1; fi
if ! node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"; then echo "Node.js is too old. Hanjip needs Node.js 22 or newer: https://nodejs.org"; exit 1; fi
node "$PWD/app.js" &
APP=$!
# The window address carries a one-time ticket, so only ask for it once Hanjip itself has answered the proof check.
URL="$(node pc/process.cjs url-proven)" || URL=""
case "$URL" in
  http://127.0.0.1:*)
    echo "Hanjip is running (Ctrl+C to stop). Opening its window; to open it again run this file again."
    if command -v open >/dev/null 2>&1; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1; fi ;;
  *) echo "Hanjip did not answer yet. The window was not opened; run this file again in a moment." ;;
esac
trap 'kill $APP 2>/dev/null' INT TERM
wait $APP
