#!/bin/bash
# stopsleep — start NEXT backend (caffeinated) and open Tailscale HTTPS tunnel.
# Usage: stopsleep  (from anywhere after aliases are set)

PROJ="$HOME/Claude/next"
PIDFILE="/tmp/next-backend.pid"

echo ""
echo "◈ NEXT — enabling remote access"
echo "────────────────────────────────"

# ── 1. Kill any stale backend ─────────────────────────────────────────────────
if [ -f "$PIDFILE" ]; then
  OLD_PID=$(cat "$PIDFILE")
  kill "$OLD_PID" 2>/dev/null && echo "  killed old backend (PID $OLD_PID)"
  rm -f "$PIDFILE"
fi
lsof -ti:8000 | xargs kill -9 2>/dev/null

# ── 2. Start backend under caffeinate ────────────────────────────────────────
#    -d prevent display sleep
#    -i prevent idle sleep
#    -m prevent disk idle sleep
#    -s prevent system sleep (AC power only)
PY=$("$PROJ/find-python.sh") || exit 1
cd "$PROJ/backend"
caffeinate -dims "$PY" -m uvicorn main:app \
  --host 127.0.0.1 --port 8000 \
  >> /tmp/next-backend.log 2>&1 &

echo $! > "$PIDFILE"
echo "  backend starting (PID $(cat $PIDFILE), log: /tmp/next-backend.log)"

# ── 3. Wait until port is answering ──────────────────────────────────────────
printf "  waiting for backend"
for i in $(seq 1 20); do
  nc -z 127.0.0.1 8000 2>/dev/null && break
  printf "."
  sleep 0.5
done
echo ""

if ! nc -z 127.0.0.1 8000 2>/dev/null; then
  echo "  ✗ backend didn't start — check /tmp/next-backend.log"
  exit 1
fi
echo "  ✓ backend up"

# ── 4. Enable Tailscale Serve (HTTPS → localhost:8000) ───────────────────────
echo "  enabling Tailscale HTTPS serve..."
# Tailscale must be connected (the menu-bar toggle can be off) or the phone has no route here
if tailscale status 2>&1 | grep -q "stopped"; then
  echo "  Tailscale was stopped — connecting..."
  tailscale up 2>&1 | sed 's/^/    /'
  sleep 2
fi
tailscale serve --bg 8000 2>&1 | sed 's/^/    /'

# ── 5. Get and display the URL ────────────────────────────────────────────────
TS_URL=$(tailscale serve status 2>/dev/null \
  | grep -E "https://[^ ]+" -o | head -1)

if [ -z "$TS_URL" ]; then
  # fallback: build from hostname
  TS_HOST=$(tailscale status --json 2>/dev/null \
    | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('Self',{}).get('DNSName','').rstrip('.'))" 2>/dev/null)
  [ -n "$TS_HOST" ] && TS_URL="https://$TS_HOST"
fi

echo "$TS_URL" > "$PROJ/.tailscale-url"

echo ""
echo "  ┌─────────────────────────────────────────────────────┐"
if [ -n "$TS_URL" ]; then
  echo "  │  Remote URL: $TS_URL"
else
  echo "  │  Run 'tailscale serve status' to get the HTTPS URL."
fi
echo "  │"
echo "  │  On your phone:"
echo "  │  1. Open the URL above in Safari"
echo "  │  2. ⚙ Settings → paste URL and auth token"
echo "  │  3. Share → Add to Home Screen"
echo "  └─────────────────────────────────────────────────────┘"
echo ""
echo "  Auth token (from .env):"
grep "^NEXT_AUTH_TOKEN=" "$PROJ/backend/.env" | head -1 | sed -E "s/^NEXT_AUTH_TOKEN=.*(.{4})$/  ends in \1/"
echo ""
echo "  Run 'gosleep' to shut down and let the Mac sleep."
echo ""
