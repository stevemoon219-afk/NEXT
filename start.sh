#!/bin/bash
# Typing NEXT in a terminal runs this: start the backend if it isn't running, then open the app.
# For phone access (and to keep the Mac awake) use stopsleep.sh instead.

DIR="$(cd "$(dirname "$0")" && pwd)"
APP="/Applications/NEXT.app"
LOG="$HOME/.next/backend.log"
up() { curl -s -m2 http://localhost:8000/health >/dev/null; }

if ! up; then
  PY=$("$DIR/find-python.sh") || exit 1
  mkdir -p "$HOME/.next"
  echo "Starting NEXT..."
  ( cd "$DIR/backend" && exec nohup "$PY" -m uvicorn main:app --host 127.0.0.1 --port 8000 >> "$LOG" 2>&1 </dev/null ) &
  for _ in $(seq 60); do up && break; sleep 0.5; done
  up || { echo "NEXT's backend didn't start. See $LOG"; exit 1; }
fi

open "$APP" && echo "NEXT is open."
