import subprocess
import requests
import re
import os
import glob
from pathlib import Path

# ── Obsidian vault ─────────────────────────────────────────────────────────────
OBSIDIAN_VAULT = Path(os.getenv(
    "OBSIDIAN_VAULT_PATH",
    os.path.expanduser(
        "~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian"
    ),
))
OBSIDIAN_DEFAULT_FOLDER = "AI"

SYSTEM_PROMPT_PATH = Path(__file__).parent / "system_prompt.md"

TOOLS = [
    {
        "name": "get_system_prompt",
        "description": "Read your own current base system prompt, exactly as stored on disk. Use before drafting any self-revision.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "update_system_prompt",
        "description": (
            "Overwrite your own base system prompt with new_text. Takes effect on your very next reply — "
            "no restart needed. Always gate behind a CONFIRM: line first per the consequential-actions rule. "
            "new_text replaces the entire file, so include everything you want kept."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "new_text": {"type": "string", "description": "The complete new system prompt text"},
            },
            "required": ["new_text"],
        },
    },
    {
        "name": "web_search",
        "description": "Search the web for current information using DuckDuckGo.",
        "input_schema": {
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    },
    {
        "name": "fetch_url",
        "description": "Fetch and read text content from any URL.",
        "input_schema": {
            "type": "object",
            "properties": {"url": {"type": "string"}},
            "required": ["url"],
        },
    },
    {
        "name": "run_applescript",
        "description": "Execute an AppleScript on macOS to control apps, read Calendar, etc.",
        "input_schema": {
            "type": "object",
            "properties": {"script": {"type": "string"}},
            "required": ["script"],
        },
    },
    {
        "name": "run_shell",
        "description": "Run a non-destructive shell command to read system info or files.",
        "input_schema": {
            "type": "object",
            "properties": {"command": {"type": "string"}},
            "required": ["command"],
        },
    },
    {
        "name": "read_file",
        "description": "Read a file from the local filesystem by path.",
        "input_schema": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    },
    {
        "name": "list_calendar_events",
        "description": "List upcoming macOS Calendar events.",
        "input_schema": {
            "type": "object",
            "properties": {"days": {"type": "integer", "default": 7}},
        },
    },
    {
        "name": "search_image",
        "description": "Find a relevant image URL for a topic to display in the HUD media panel.",
        "input_schema": {
            "type": "object",
            "properties": {"topic": {"type": "string"}},
            "required": ["topic"],
        },
    },
    {
        "name": "obsidian_read",
        "description": (
            "Read a note from the Obsidian vault (vault: Obsidian). "
            "path is relative to vault root, e.g. 'AI/context.md'. "
            "Omit path to read AI/context.md (the default context note)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative path within vault, e.g. 'AI/sessions/2026-06-07.md'. Defaults to AI/context.md.",
                }
            },
        },
    },
    {
        "name": "obsidian_write",
        "description": (
            "Create or overwrite a note in the Obsidian vault. "
            "path is relative to vault root. Defaults to AI/ folder if no folder specified. "
            "Use for saving session summaries, context, or any persistent note."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "path":    {"type": "string", "description": "Relative path, e.g. 'AI/sessions/2026-06-07.md'"},
                "content": {"type": "string", "description": "Full note content in Markdown"},
            },
            "required": ["path", "content"],
        },
    },
    {
        "name": "obsidian_append",
        "description": (
            "Append text to an existing Obsidian note, or create it if absent. "
            "Good for adding log entries without overwriting existing content."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "path":    {"type": "string"},
                "content": {"type": "string"},
            },
            "required": ["path", "content"],
        },
    },
    {
        "name": "obsidian_search",
        "description": "Search for notes in the Obsidian vault by filename or content keyword. Returns matching file paths and excerpts.",
        "input_schema": {
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    },
    {
        "name": "obsidian_list",
        "description": "List notes in a folder of the Obsidian vault. Defaults to the AI folder.",
        "input_schema": {
            "type": "object",
            "properties": {
                "folder": {"type": "string", "description": "Folder relative to vault root. Defaults to 'AI'."},
            },
        },
    },
    {
        "name": "spotify",
        "description": (
            "Control Spotify on macOS. Use this for ALL music requests — never use run_applescript for Spotify. "
            "action='play' opens Spotify and searches for a song (provide query). "
            "action='pause' toggles play/pause. action='next' skips. "
            "action='previous' goes back. action='volume' sets volume 0-100 (provide level in query)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["play", "pause", "next", "previous", "volume"],
                },
                "query": {
                    "type": "string",
                    "description": "Song + artist for 'play'; volume level 0-100 for 'volume'.",
                },
            },
            "required": ["action"],
        },
    },
]


async def execute(name: str, inputs: dict) -> str:
    import asyncio
    try:
        if name == "get_system_prompt":
            return SYSTEM_PROMPT_PATH.read_text()
        if name == "update_system_prompt":
            SYSTEM_PROMPT_PATH.write_text(inputs["new_text"])
            return "System prompt updated — takes effect on next reply."
        if name == "web_search":
            return _search(inputs["query"])
        if name == "fetch_url":
            return _fetch(inputs["url"])
        if name == "run_applescript":
            return _applescript(inputs["script"])
        if name == "run_shell":
            return _shell(inputs["command"])
        if name == "read_file":
            return _read_file(inputs["path"])
        if name == "list_calendar_events":
            return _calendar(inputs.get("days", 7))
        if name == "search_image":
            return _image(inputs["topic"])
        if name == "obsidian_read":
            return _obsidian_read(inputs.get("path", "AI/context.md"))
        if name == "obsidian_write":
            return _obsidian_write(inputs["path"], inputs["content"])
        if name == "obsidian_append":
            return _obsidian_append(inputs["path"], inputs["content"])
        if name == "obsidian_search":
            return _obsidian_search(inputs["query"])
        if name == "obsidian_list":
            return _obsidian_list(inputs.get("folder", OBSIDIAN_DEFAULT_FOLDER))
        if name == "spotify":
            # Run in thread — has time.sleep() calls that would block the event loop
            return await asyncio.to_thread(
                _spotify, inputs.get("action", "play"), inputs.get("query", "")
            )
        return f"Unknown tool: {name}"
    except Exception as e:
        return f"Tool error ({name}): {e}"


# ── Obsidian helpers ──────────────────────────────────────────────────────────

def _obsidian_path(rel: str) -> Path:
    """Resolve a vault-relative path, defaulting loose filenames to the AI folder."""
    rel = rel.strip().lstrip("/")
    p = OBSIDIAN_VAULT / rel
    # If caller gave just a filename with no folder, drop it in AI/
    if "/" not in rel:
        p = OBSIDIAN_VAULT / OBSIDIAN_DEFAULT_FOLDER / rel
    return p


def _obsidian_read(path: str) -> str:
    p = _obsidian_path(path)
    if not p.exists():
        return f"Note not found: {path}"
    try:
        text = p.read_text(errors="replace")
        return text[:6000] + ("\n…[truncated]" if len(text) > 6000 else "")
    except Exception as e:
        return f"Read error: {e}"


def _obsidian_write(path: str, content: str) -> str:
    p = _obsidian_path(path)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        return f"Saved: {p.relative_to(OBSIDIAN_VAULT)}"
    except Exception as e:
        return f"Write error: {e}"


def _obsidian_append(path: str, content: str) -> str:
    p = _obsidian_path(path)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a") as f:
            f.write(("\n" if p.exists() else "") + content)
        return f"Appended to: {p.relative_to(OBSIDIAN_VAULT)}"
    except Exception as e:
        return f"Append error: {e}"


def _obsidian_search(query: str) -> str:
    q = query.lower()
    results = []
    try:
        for md in OBSIDIAN_VAULT.rglob("*.md"):
            # Skip .obsidian internals
            if ".obsidian" in md.parts:
                continue
            rel = str(md.relative_to(OBSIDIAN_VAULT))
            # Filename match
            if q in md.stem.lower():
                results.append(f"[name] {rel}")
                continue
            # Content match — read first 2KB only
            try:
                snippet = md.read_text(errors="replace")[:2000]
                idx = snippet.lower().find(q)
                if idx != -1:
                    start = max(0, idx - 60)
                    excerpt = snippet[start:idx + 120].replace("\n", " ").strip()
                    results.append(f"[content] {rel}: …{excerpt}…")
            except Exception:
                pass
        if not results:
            return f"No notes matching '{query}'."
        return "\n".join(results[:20])
    except Exception as e:
        return f"Search error: {e}"


def _obsidian_list(folder: str) -> str:
    p = OBSIDIAN_VAULT / folder.strip("/")
    if not p.exists():
        return f"Folder not found: {folder}"
    try:
        items = []
        for child in sorted(p.iterdir()):
            if child.name.startswith("."):
                continue
            label = child.name + ("/" if child.is_dir() else "")
            items.append(label)
        return "\n".join(items) if items else f"{folder}/ is empty."
    except Exception as e:
        return f"List error: {e}"


def _search(query: str) -> str:
    try:
        r = requests.get(
            "https://api.duckduckgo.com/",
            params={"q": query, "format": "json", "no_html": 1, "skip_disambig": 1},
            timeout=10,
            headers={"User-Agent": "Mozilla/5.0"},
        )
        d = r.json()
        parts = []
        if d.get("AbstractText"):
            parts.append(d["AbstractText"])
        for item in d.get("RelatedTopics", [])[:4]:
            if isinstance(item, dict) and item.get("Text"):
                parts.append(item["Text"])
        return "\n".join(parts) if parts else f"No results for: {query}"
    except Exception as e:
        return f"Search failed: {e}"


def _fetch(url: str) -> str:
    try:
        r = requests.get(url, timeout=15, headers={"User-Agent": "Mozilla/5.0"})
        text = re.sub(r"<[^>]+>", " ", r.text)
        text = re.sub(r"\s+", " ", text).strip()
        return text[:3000]
    except Exception as e:
        return f"Fetch failed: {e}"


def _applescript(script: str) -> str:
    res = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=30)
    return res.stdout.strip() or res.stderr.strip() or "Done."


def _shell(cmd: str) -> str:
    blocked = ["rm -rf", "mkfs", "dd if=", ">>/etc", "sudo rm", "diskutil erase"]
    if any(b in cmd.lower() for b in blocked):
        return "Blocked: destructive command. Confirm explicitly before I proceed, sir."
    res = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=30)
    return (res.stdout + res.stderr).strip()[:2000]


def _read_file(path: str) -> str:
    p = Path(os.path.expanduser(path))
    if not p.exists():
        return f"Not found: {path}"
    if p.stat().st_size > 500_000:
        return "File exceeds 500KB limit."
    return p.read_text(errors="replace")[:3000]


def _calendar(days: int) -> str:
    script = f"""
set output to ""
set today to current date
set future to today + ({days} * days)
tell application "Calendar"
    repeat with cal in calendars
        set evts to every event of cal whose start date >= today and start date <= future
        repeat with evt in evts
            set output to output & (summary of evt) & " — " & (start date of evt as string) & linefeed
        end repeat
    end repeat
end tell
return output
"""
    result = _applescript(script)
    return result if result and result != "Done." else "No upcoming events found."


def _spotify(action: str, query: str = "") -> str:
    import time, urllib.parse

    # Activate Spotify — open it if not running
    _applescript('tell application "Spotify" to activate')

    if action == "play":
        time.sleep(2)  # wait for Spotify to fully launch
        encoded = urllib.parse.quote(query)
        # Navigate Spotify to the search results page via URL scheme
        subprocess.run(["open", f"spotify:search:{encoded}"], capture_output=True, timeout=8)
        time.sleep(2)  # wait for search results to load
        # Attempt to play the first result
        _applescript('tell application "Spotify" to play')
        return f"Playing '{query}' on Spotify, sir."

    if action == "pause":
        return _applescript('tell application "Spotify" to playpause')

    if action == "next":
        _applescript('tell application "Spotify" to next track')
        return "Next track, sir."

    if action == "previous":
        _applescript('tell application "Spotify" to previous track')
        return "Previous track, sir."

    if action == "volume":
        try:
            level = max(0, min(100, int(float(query))))
        except ValueError:
            level = 50
        _applescript(f'tell application "Spotify" to set sound volume to {level}')
        return f"Volume set to {level}, sir."

    return "Unknown Spotify action."


def _image(topic: str) -> str:
    try:
        r = requests.get(
            "https://en.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "titles": topic,
                "prop": "pageimages",
                "format": "json",
                "pithumbsize": 500,
            },
            timeout=10,
        )
        for page in r.json().get("query", {}).get("pages", {}).values():
            url = page.get("thumbnail", {}).get("source", "")
            if url:
                return url
    except Exception:
        pass
    return ""
