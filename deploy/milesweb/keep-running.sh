#!/bin/sh
# Keeps JewelX running inside the MilesWeb site container.
#
# The container's built-in Node app (Explorix Jewel ERP) starts this script in the
# background from its `npm start`, so JewelX comes back after every container restart.
# Only one copy runs at a time (flock); extra starts exit at once. If JewelX stops, it is
# started again after a short pause. Nothing here can stop or slow the other app.
#
# Logs: jewelx.log next to this script (trimmed to the last 5 MB when it passes 20 MB).

APP_DIR=$(cd "$(dirname "$0")" && pwd)
cd "$APP_DIR" || exit 0

exec 9>"$APP_DIR/.keep-running.lock"
flock -n 9 || exit 0

LOG="$APP_DIR/jewelx.log"
NODE=$(command -v node)
[ -n "$NODE" ] || NODE="$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | grep '^v22' | tail -1)/bin/node"

trim_log() {
  if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 20000000 ]; then
    tail -c 5000000 "$LOG" > "$LOG.tmp" && cat "$LOG.tmp" > "$LOG" && rm -f "$LOG.tmp"
  fi
}

# Trim the log every hour while running (the server appends, so rewriting in place is safe).
( while sleep 3600; do trim_log; done ) 9>&- &

while :; do
  trim_log
  if [ -f "$APP_DIR/server/server.js" ] && [ -f "$APP_DIR/.env" ]; then
    echo "[keep-running] $(date -u +%FT%TZ) starting JewelX" >> "$LOG"
    "$NODE" server/server.js >> "$LOG" 2>&1 9>&-
    echo "[keep-running] $(date -u +%FT%TZ) JewelX exited with code $?" >> "$LOG"
    sleep 5
  else
    sleep 60
  fi
done
