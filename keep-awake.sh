#!/bin/bash
# keep-awake.sh — runs the NEXT backend inside caffeinate so the Mac stays
# awake while serving. Prevents idle/display sleep; system sleep on AC power.
#
# Caveat: a MacBook with the lid closed on battery will still sleep despite
# caffeinate. Needs AC power or an external monitor to stay truly awake.

PY=$("$(dirname "$0")/find-python.sh") || exit 1
cd "$(dirname "$0")/backend"

echo "[NEXT] Starting backend with caffeinate..."
echo "[NEXT] Mac will stay awake while this process is running."
echo "[NEXT] Ctrl-C to stop."
echo ""

# -d  prevent display sleep
# -i  prevent idle sleep
# -m  prevent disk idle sleep
# -s  prevent system sleep (AC power only)
exec caffeinate -dims "$PY" -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
