#!/bin/sh
# Hanjip for macOS / Linux (experimental). On Windows, double-click the Start bat file instead.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then echo "Hanjip needs Node.js 22 or newer: https://nodejs.org"; exit 1; fi
if ! node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)"; then echo "Node.js is too old. Hanjip needs Node.js 22 or newer: https://nodejs.org"; exit 1; fi
port() { node -e "try{const p=require('path'),{localDir}=require('./core/localdir');console.log(JSON.parse(require('fs').readFileSync(p.join(localDir(process.cwd()),'hanjip.json'),'utf8')).port||8740)}catch(e){console.log(8740)}"; }
node "$PWD/app.js" &
APP=$!
sleep 2
URL="$(node -e "const {localDir}=require('./core/localdir'),{openUrl}=require('./core/gate');console.log(openUrl(localDir(process.cwd()),$(port)))")"
echo "Hanjip is running (Ctrl+C to stop). Opening its window; to open it again run this file again."
if command -v open >/dev/null 2>&1; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1; fi
trap 'kill $APP 2>/dev/null' INT TERM
wait $APP
