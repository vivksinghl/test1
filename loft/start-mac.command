#!/bin/bash
# Double-click to play. Close this window to stop.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
fail() { echo; echo "$1"; read -r -p "Press Return to close."; exit 1; }
command -v node >/dev/null || fail "Loft needs Node.js. Install the LTS version from https://nodejs.org and run this again."
if [ ! -d node_modules ]; then
  echo "First run: installing. This takes a minute."
  npm ci || fail "Install failed. Check your internet connection."
fi
npm run build || fail "Build failed."
node server.mjs & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
kill -0 $SERVER 2>/dev/null || fail "Loft couldn't start. It may already be running at http://localhost:5180"
URL=http://localhost:5180
# Chrome is what Loft is tested with. The separate profile keeps your own browser untouched.
open -na "Google Chrome" --args --app=$URL --start-fullscreen --autoplay-policy=no-user-gesture-required \
  --user-data-dir="$HOME/Library/Application Support/Loft/Browser" 2>/dev/null \
  || { echo "Google Chrome is recommended. Opening your default browser instead."; open "$URL"; }
wait $SERVER
