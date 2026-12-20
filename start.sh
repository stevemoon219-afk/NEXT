#!/bin/bash

# If both servers are already running, just focus the browser tab
if nc -z localhost 8000 2>/dev/null && nc -z localhost 5174 2>/dev/null; then
    osascript <<'EOF'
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
EOF
    exit 0
fi

# Cold start — kill stale backend, then launch backend (with caffeinate) + both frontends
osascript <<EOF
tell application "Terminal"
    activate
    do script "lsof -ti:8000 | xargs kill -9 2>/dev/null; ~/Claude/next/keep-awake.sh"
    delay 1
    tell application "System Events" to keystroke "t" using command down
    delay 1
    do script "cd ~/Claude/next/frontend && npm run dev" in front window
    delay 1
    tell application "System Events" to keystroke "t" using command down
    delay 1
    do script "cd ~/Claude/next/chat && npm run dev" in front window
end tell
EOF

# Wait until Vite is actually listening, then open/focus the browser
echo "Waiting for NEXT to come online..."
until nc -z localhost 5174 2>/dev/null; do
    sleep 0.5
done

echo "NEXT online. Opening..."
osascript <<'EOF'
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
EOF
