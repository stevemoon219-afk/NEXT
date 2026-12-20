#!/bin/bash
cd "$(dirname "$0")/backend"
python3 -m uvicorn main:app --reload --port 8000 &

cd "$(dirname "$0")/frontend"
npm run dev &

open http://localhost:5174
wait
