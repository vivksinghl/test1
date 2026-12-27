#!/bin/sh
# Installs whatever is missing, then opens the lab in your browser.
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js 20.19 or newer first: https://nodejs.org"; exit 1; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>20||(a===20&&b>=19)?0:1)' || { echo "Node.js 20.19 or newer is needed, found $(node -v)."; exit 1; }
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --no-audit --no-fund; fi
node scripts/install.mjs
if [ ! -f web/dist/index.html ] || [ -n "$(find web/src web/index.html vite.config.js -newer web/dist/index.html 2>/dev/null)" ]; then npm run build --silent; fi
exec node server/index.js "$@"
