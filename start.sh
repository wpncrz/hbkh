#!/usr/bin/env bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Zainstaluj Node.js 18+ (https://nodejs.org)"; exit 1; }
[ -d node_modules ] || npm install --omit=dev
( sleep 1.5; (xdg-open http://localhost:3777 || open http://localhost:3777) >/dev/null 2>&1 ) &
node server/index.js
