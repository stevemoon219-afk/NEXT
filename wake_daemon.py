#!/usr/bin/env python3
"""
NEXT Wake Daemon
Listens for a double-clap system-wide and starts NEXT (backend + frontend)
then brings the browser to the foreground.

Usage:
  python3 ~/Claude/next/wake_daemon.py        # run in foreground
  python3 ~/Claude/next/wake_daemon.py &      # run in background (WAKE alias)

Requirements:
  pip3 install sounddevice numpy
"""

import subprocess
import sys
import time
import os

# ── Install deps if missing ──────────────────────────────────────────────────
def ensure(pkg):
    try:
        __import__(pkg)
    except ImportError:
        print(f"Installing {pkg}…")
        subprocess.run([sys.executable, "-m", "pip", "install", pkg], capture_output=True)

ensure("sounddevice")
ensure("numpy")

import sounddevice as sd   # noqa: E402
import numpy as np         # noqa: E402

# ── Tuning ────────────────────────────────────────────────────────────────────
THRESHOLD   = 0.07   # amplitude 0-1; lower = more sensitive
MIN_GAP     = 0.22   # seconds between the two claps (min)
MAX_GAP     = 1.4    # seconds (window closes after this)
SAMPLE_RATE = 16_000
BLOCK_SIZE  = 512

START_SH    = os.path.expanduser("~/Claude/next/start.sh")

# ── State ─────────────────────────────────────────────────────────────────────
first_clap  = 0.0
clap_locked = False
triggered   = False

def launch_next():
    """Start NEXT if not already running, then focus the browser tab."""
    global triggered
    triggered = True
    print("⬡  Double-clap detected — launching NEXT…")

    backend_up  = subprocess.run(["nc", "-z", "localhost", "8000"],
                                 capture_output=True).returncode == 0
    frontend_up = subprocess.run(["nc", "-z", "localhost", "5174"],
                                 capture_output=True).returncode == 0

    if backend_up and frontend_up:
        # Servers are already running — just bring the browser to the front
        focus_browser()
    else:
        # Cold start — run start.sh (it opens the browser when ready)
        subprocess.Popen(["bash", START_SH])

    # Reset after a cooldown so daemon doesn't fire again immediately
    time.sleep(5)
    triggered = False

def focus_browser():
    """Bring Chrome (or Safari) to the front on the localhost:5174 tab."""
    script = """
tell application "Google Chrome"
    activate
    set found to false
    repeat with w in every window
        repeat with t in every tab of w
            if URL of t contains "localhost:5174" then
                set active tab index of w to (tab index of t)
                set index of w to 1
                set found to true
                exit repeat
            end if
        end repeat
        if found then exit repeat
    end repeat
    if not found then
        open location "http://localhost:5174"
    end if
end tell
"""
    try:
        subprocess.run(["osascript", "-e", script], capture_output=True, timeout=5)
    except Exception:
        # Chrome not open — start.sh will handle opening
        pass

def audio_callback(indata, frames, time_info, status):
    global first_clap, clap_locked

    if triggered:
        return

    amplitude = float(np.abs(indata).mean())
    now = time.time()

    if amplitude > THRESHOLD and not clap_locked:
        clap_locked = True
        if first_clap == 0 or now - first_clap > MAX_GAP:
            first_clap = now          # record first clap
        elif now - first_clap >= MIN_GAP:
            # Second clap in window — fire!
            first_clap = 0
            import threading
            threading.Thread(target=launch_next, daemon=True).start()
    elif amplitude < THRESHOLD * 0.4:
        clap_locked = False           # sound died — ready for next transient

# ── Main ──────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    print("◉  NEXT Wake Daemon listening… (double-clap to start NEXT)")
    print("   Press Ctrl-C to stop.\n")
    try:
        with sd.InputStream(
            callback=audio_callback,
            channels=1,
            samplerate=SAMPLE_RATE,
            blocksize=BLOCK_SIZE,
            dtype="float32",
        ):
            while True:
                time.sleep(0.1)
    except KeyboardInterrupt:
        print("\n◌  Wake Daemon stopped.")
    except Exception as e:
        print(f"Error: {e}")
        print("Make sure you have mic permission and run: pip3 install sounddevice numpy")
