#!/bin/bash
# Print the first Python that has NEXT's packages installed. A newer system-wide python3
# (e.g. after installing another Python) usually doesn't have them.
for py in python3 python3.12 python3.13 /usr/local/bin/python3.12; do
  p=$(command -v "$py") || continue
  "$p" -c 'import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in ("fastapi", "uvicorn", "anthropic")))' 2>/dev/null && { echo "$p"; exit 0; }
done
echo "[NEXT] No Python with NEXT's packages found. Run: python3 -m pip install -r backend/requirements.txt" >&2
exit 1
