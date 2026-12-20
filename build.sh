#!/bin/bash
# Build both NEXT frontends for the FastAPI backend to serve on :8000.
#   http://localhost:8000/      → desktop browsers redirect to /hud/, phones get the chat app
#   http://localhost:8000/hud/  → desktop HUD explicitly
#   http://localhost:8000/?m=1  → chat app on a desktop browser
set -e
cd "$(dirname "$0")"
echo "[NEXT] building HUD (frontend) ..." && (cd frontend && npm run build)
echo "[NEXT] building chat ..."           && (cd chat && npm run build)
echo "[NEXT] done. Restart the backend if it is running (--reload picks up main.py only)."
