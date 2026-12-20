#!/bin/bash
# gosleep — shut down NEXT remote access and let the Mac sleep again.
# Usage: gosleep  (from anywhere after aliases are set)

PROJ="$HOME/Claude/next"
PIDFILE="/tmp/next-backend.pid"

echo ""
echo "◈ NEXT — disabling remote access"
echo "────────────────────────────────"

# ── 1. Stop Tailscale Serve ───────────────────────────────────────────────────
echo "  stopping Tailscale serve..."
tailscale serve off 2>&1 | sed 's/^/    /'
echo "  ✓ Tailscale serve off"

# ── 2. Kill the backend ───────────────────────────────────────────────────────
if [ -f "$PIDFILE" ]; then
  PID=$(cat "$PIDFILE")
  # Kill the whole caffeinate process group so the child uvicorn dies too
  kill -- -"$PID" 2>/dev/null || kill "$PID" 2>/dev/null
  rm -f "$PIDFILE"
  echo "  ✓ backend stopped (was PID $PID)"
fi

# Belt-and-suspenders: kill anything still on 8000
lsof -ti:8000 | xargs kill -9 2>/dev/null

# ── 3. Confirm ────────────────────────────────────────────────────────────────
sleep 0.5
if nc -z 127.0.0.1 8000 2>/dev/null; then
  echo "  ✗ something is still on port 8000 — run: lsof -ti:8000 | xargs kill -9"
else
  echo "  ✓ port 8000 free"
fi

echo ""
echo "  Mac can sleep. Run 'stopsleep' to bring NEXT back online."
echo ""
