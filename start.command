#!/bin/bash
PY=$("$(dirname "$0")/find-python.sh") || exit 1
cd "$(dirname "$0")/backend"
"$PY" -m uvicorn main:app --reload --port 8000 &

cd "$(dirname "$0")/frontend"
npm run dev &

open http://localhost:5174
wait
