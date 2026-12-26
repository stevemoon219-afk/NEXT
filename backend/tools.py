"""
NEXT tool registry.

Register a tool with the @tool decorator; the model sees every registered
tool (minus config `disabled_tools`) and execute() dispatches by name.
Sync functions run in a worker thread so they never block the event loop.

Extensions: any *.py in backend/tools_ext/ is imported at startup and can
register its own tools with the same decorator — no edits here needed.
"""
import asyncio
import copy
import importlib.util
import inspect
import json
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path

import requests

import approvals
import calc
import config
import observed
import policy

# ── Paths ─────────────────────────────────────────────────────────────────────
OBSIDIAN_VAULT = Path(os.getenv(
    "OBSIDIAN_VAULT_PATH",
    os.path.expanduser("~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian"),
))
SYSTEM_PROMPT_PATH = Path(__file__).parent / "system_prompt.md"
MODES_DIR          = Path(__file__).parent / "prompts" / "modes"
EXT_DIR            = Path(__file__).parent / "tools_ext"


def _default_folder() -> str:
    return config.get().get("obsidian_folder", "AI")


# ── Registry ──────────────────────────────────────────────────────────────────
REGISTRY: dict[str, dict] = {}


def tool(name: str, description: str, params: dict | None = None,
         required: list[str] | None = None, strict: bool = False):
    """Register fn as a model-callable tool.

    params: JSON-schema properties dict. Function kwargs must match its keys.
    """
    spec = {
        "name": name,
        "description": description,
        "input_schema": {
            "type": "object",
            "properties": params or {},
            "required": required or [],
        },
    }
    if strict:
        spec["strict"] = True
        spec["input_schema"]["additionalProperties"] = False

    def deco(fn):
        REGISTRY[name] = {"spec": spec, "fn": fn, "async": inspect.iscoroutinefunction(fn)}
        return fn
    return deco


def tool_specs(disabled: list[str] | None = None) -> list[dict]:
    """Tool definitions for the API, in stable (sorted) order for cache hits."""
    off = set(disabled or [])
    return [REGISTRY[n]["spec"] for n in sorted(REGISTRY) if n not in off]


async def execute(name: str, inputs: dict) -> str:
    """The only way a tool runs. The policy gate decides first; the model can't skip it."""
    entry = REGISTRY.get(name)
    if not entry:
        return f"Unknown tool: {name}"
    if name in set(config.get().get("disabled_tools", [])):
        return f"Tool '{name}' is disabled in config."
    st, kwargs, out = computer.current_state(), {}, ""
    st.undo, st.checked, st.outcome, st.action, st.decision = None, False, "refused", None, None
    try:
        # Drop any keys the function does not accept (model may add extras)
        sig = inspect.signature(entry["fn"])
        accepts_any = any(p.kind == p.VAR_KEYWORD for p in sig.parameters.values())
        kwargs = {k: v for k, v in (inputs or {}).items() if accepts_any or k in sig.parameters}
        kwargs = copy.deepcopy(kwargs)      # what Steve approves is exactly what runs
        refusal = await _gate(name, kwargs)
        if refusal:
            return refusal
        computer.cursors.say(st.agent, await asyncio.to_thread(computer.doing, name, kwargs))
        try:
            if entry["async"]:
                out = await entry["fn"](**kwargs)
            else:
                out = await asyncio.to_thread(entry["fn"], **kwargs)
            if not getattr(out, "is_tool_image", False):    # computer.ToolImage carries a screenshot back to the model
                out = _redact(out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, default=str))
        except Exception as e:
            out = _redact(f"Tool error ({name}): {e}")
        saved = await asyncio.to_thread(computer.after, name, kwargs, st.decision, st, out, st.action)
        if st.recipe and not saved:
            st.outcome = "failed"
            return f"Tool error: the action log can't be written, so the recipe stops here. {out}"
        if st.task.paused and name in computer.SCREEN_ACTS:     # Steve took the mouse in the middle of this
            await computer.wait_if_paused(st)
            st.outcome = "failed"
            return computer.stopped_text(st) if st.halted else computer.TOOK_OVER_TEXT
        return out
    except Exception as e:
        return _redact(f"Tool error ({name}): {e}")


async def _gate(name: str, kwargs: dict) -> str | None:
    """None if the tool may run now, otherwise the message the model gets instead."""
    st = computer.current_state()
    await computer.wait_if_paused(st)
    if st.halted:
        return computer.stopped_text(st)
    if (problem := await asyncio.to_thread(computer.preflight, name, st)):
        return problem

    look = lambda: asyncio.to_thread(policy.check, name, kwargs, st, computer.probe)
    d = st.decision = await look()
    if name in ("run_shell", "run_applescript") and d.tier > policy.READ and not st.active and d.tier < policy.NEVER:
        return f"Tool error: {computer.NEED_COUNT_TEXT}"
    if d.tier == policy.NEVER:
        approvals.log(name, kwargs, d, st.agent, "gate", "refused", st.task.id)
        return f"Refused: {d.reason} Don't try another way; tell Steve and let him do it himself."
    d, refusal = observed.check(kwargs, d, st.task)
    if refusal:
        approvals.log(name, kwargs, d, st.agent, "gate", "refused: from text NEXT read", st.task.id)
        return refusal
    if (problem := computer.before(name, kwargs, d, st)):
        return problem
    if d.tier < policy.ASK and (not st.recipe or d.tier <= st.max_tier):
        if d.tier > policy.READ:
            st.action = approvals.log(name, kwargs, d, st.agent, "recipe" if st.recipe else "gate", "allowed", st.task.id)
            if st.recipe and not st.action:
                return "Tool error: the action log can't be written, so the recipe stops here."
        return None

    key = (name, json.dumps(kwargs, sort_keys=True, default=str))
    if key in st.declined:
        return "Steve already declined this exact action. Don't ask again or try it another way."
    computer.hand.forget()                  # Steve needs the mouse to answer: that isn't taking over
    computer.cursors.say(st.agent, "Waiting for you")
    answer = await approvals.approvals.ask(name, d, st.agent, computer.COLORS.get(st.agent, "#FFFFFF"))
    st.action = approvals.log(name, kwargs, d, st.agent, "steve", answer, st.task.id)
    if answer == approvals.STOPPED or st.halted:
        return computer.stopped_text(st)
    if answer == approvals.DENY:
        st.declined.add(key)
        st.outcome = "declined"
        return "Steve declined. The action did not run. Don't try the same thing another way."
    if answer != approvals.ALLOW:
        st.outcome = "no answer"
        return ("No answer from Steve within 2 minutes, so the action did not run. "
                "Don't try the same thing another way. Tell him it's still waiting for his OK.")
    if name in policy.TARGETED:             # up to 2 minutes have passed: is it still the same control?
        now = await look()
        if now.tier > d.tier or now.target != d.target:
            return "Tool error: the screen changed while Steve was deciding, so nothing was done. Look again first."
    return None


_KEY_SHAPE = re.compile(r"sk-ant-[A-Za-z0-9_\-]{16,}")

def _redact(text: str) -> str:
    """Hide the values in backend/.env, whichever command printed them (`grep -r`, for one)."""
    try:
        lines = (Path(__file__).parent / ".env").read_text().splitlines()
    except OSError:
        lines = []
    for line in lines:
        k, eq, v = line.partition("=")
        v = v.strip().strip("'\"")
        if eq and not k.lstrip().startswith("#") and len(v) >= 12 and v in text:
            text = text.replace(v, "[hidden]")
    return _KEY_SHAPE.sub("[hidden]", text)


def run_child(args, timeout: float, shell: bool = False) -> subprocess.CompletedProcess:
    """subprocess.run in its own process group, so the emergency stop can end it."""
    began = approvals.stop.count
    p = subprocess.Popen(args, shell=shell, text=True, start_new_session=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        if not approvals.stop.track(p, began):
            approvals.kill_group(p)
        out, err = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        approvals.kill_group(p)
        p.communicate()
        raise
    finally:
        approvals.stop.forget(p)
    return subprocess.CompletedProcess(args, p.returncode, out, err)


# ═════════════════════════════════════════════════════════════════════════════
# Self-editing: prompt, config, modes
# ═════════════════════════════════════════════════════════════════════════════

@tool("get_system_prompt",
      "Read your own current base system prompt, exactly as stored on disk. Use before drafting any self-revision.")
def get_system_prompt():
    return SYSTEM_PROMPT_PATH.read_text()


@tool("update_system_prompt",
      "Overwrite your own base system prompt with new_text. Takes effect on your very next reply — "
      "no restart needed. NEXT shows Steve the full text and asks him before it is written. "
      "new_text replaces the entire file, so include everything you want kept. "
      "Placeholders {{assistant_name}}, {{callsign}}, {{honorific}}, {{user_name}} are filled from config.",
      {"new_text": {"type": "string", "description": "The complete new system prompt text"}},
      ["new_text"])
def update_system_prompt(new_text: str):
    SYSTEM_PROMPT_PATH.write_text(new_text)
    return "System prompt updated — takes effect on next reply."


@tool("get_config",
      "Read the current runtime configuration (model, effort, persona names, voice, enabled tools, history depth, etc.).")
def get_config():
    return json.dumps(config.get(), indent=2)


@tool("update_config",
      "Change runtime configuration. Pass only the keys to change as a JSON object string; "
      "a null value resets that key to its default. Applies on the next reply. NEXT asks Steve first. "
      "Known keys: model, effort (low|medium|high|xhigh|max), max_tokens, history_messages, "
      "assistant_name, callsign, honorific, user_name, server_web_tools, web_search_max_uses, "
      "disabled_tools (list), tts_engine (kokoro|edge), tts_voice, tts_speed, tts_edge_voice, whisper_model, memory_note, default_mode.",
      {"patch": {"type": "string", "description": "JSON object of keys to change, e.g. {\"effort\": \"high\"}"}},
      ["patch"])
def update_config(patch: str):
    data = json.loads(patch)
    if not isinstance(data, dict):
        return "patch must be a JSON object."
    if (mine := {"thesis_budget_usd", "model_prices"} & set(data)):
        return f"Tool error: only Steve sets {' and '.join(sorted(mine))}. He does it in NEXT's window under Theses, Budget."
    new = config.update(data)
    return "Config updated: " + json.dumps({k: new.get(k) for k in data})


@tool("list_modes",
      "List the response modes available (files in prompts/modes) with their effort overrides. A client selects one via the request's intent field.")
def list_modes():
    rows = [f"{m} ({', '.join(f'{k}={v}' for k, v in mode_meta(m).items()) or 'defaults'})" for m in mode_names()]
    return "\n".join(rows) or "No modes defined."


def mode_names() -> list[str]:
    if not MODES_DIR.exists():
        return []
    return sorted(p.stem for p in MODES_DIR.glob("*.md"))


def _parse_front_matter(raw: str) -> tuple[dict, str]:
    """Optional leading block:  ---\nkey: value\n---   (ints/floats/bools coerced)."""
    if not raw.startswith("---"):
        return {}, raw
    parts = raw.split("---", 2)
    if len(parts) < 3:
        return {}, raw
    meta = {}
    for line in parts[1].splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        v = v.strip()
        if v.lower() in ("true", "false"):
            v = v.lower() == "true"
        else:
            try:
                v = int(v) if v.lstrip("-").isdigit() else float(v)
            except ValueError:
                pass
        meta[k.strip()] = v
    return meta, parts[2]


def mode_meta(name: str) -> dict:
    """Per-mode overrides from the file's front matter: effort, model, max_rounds, max_tokens, thinking_display."""
    if not name or name == "normal":
        return {}
    p = MODES_DIR / f"{name}.md"
    return _parse_front_matter(p.read_text())[0] if p.exists() else {}


def mode_text(name: str) -> str:
    if not name or name == "normal":
        return ""
    p = MODES_DIR / f"{name}.md"
    return _parse_front_matter(p.read_text())[1].strip() if p.exists() else ""


# ═════════════════════════════════════════════════════════════════════════════
# Calculator
# ═════════════════════════════════════════════════════════════════════════════

@tool("calculate",
      "Work out one numeric expression exactly as written, such as 2*pi*sqrt(1.5/9.8) or 3**7 - 5. Use it for every number you state. "
      "Numbers, + - * / **, brackets, pi, e, and functions such as sqrt, exp, log (natural), log10, sin, cos, tan (radians), atan2, "
      "factorial and comb. Exponents up to 100. No variables: put the numbers in.",
      {"expression": {"type": "string"}}, ["expression"])
def calculate(expression: str):
    out = calc.show(calc.evaluate(expression))
    computer.current_state().worked_out = True      # lets disagree() be sure of a number
    return out


# ═════════════════════════════════════════════════════════════════════════════
# Long-term memory
# ═════════════════════════════════════════════════════════════════════════════

@tool("remember",
      "Store one durable fact about the user, a preference, a project, or a decision in long-term memory. "
      "It is injected into your context on every future reply. One concise line per fact.",
      {"fact": {"type": "string", "description": "The fact to remember, one line."}},
      ["fact"])
def remember(fact: str):
    note = config.get().get("memory_note", "AI/memory.md")
    line = f"- {datetime.now().strftime('%Y-%m-%d')} — {fact.strip()}"
    return _obsidian_append(note, line)


@tool("forget",
      "Remove lines from long-term memory that contain the given text (case-insensitive). NEXT asks Steve first.",
      {"text": {"type": "string"}}, ["text"])
def forget(text: str):
    p = _obsidian_path(config.get().get("memory_note", "AI/memory.md"))
    if not p.exists():
        return "Memory note is empty."
    lines = p.read_text().splitlines()
    keep  = [l for l in lines if text.lower() not in l.lower()]
    p.write_text("\n".join(keep) + ("\n" if keep else ""))
    return f"Removed {len(lines) - len(keep)} line(s)."


def memory_text() -> str:
    try:
        p = _obsidian_path(config.get().get("memory_note", "AI/memory.md"))
    except ValueError:
        return ""                       # a bad memory_note setting must not stop every reply
    if not p.exists():
        return ""
    return p.read_text(errors="replace")[:6000]


# ═════════════════════════════════════════════════════════════════════════════
# Web
# ═════════════════════════════════════════════════════════════════════════════

def web_search_snippets(query: str, n: int = 6) -> list[dict]:
    """Best-effort search: ddgs (full results) → DuckDuckGo instant answers."""
    try:
        from ddgs import DDGS
        with DDGS() as d:
            hits = list(d.text(query, max_results=n))
        if hits:
            return [{"title": h.get("title", ""), "url": h.get("href", ""), "snippet": h.get("body", "")} for h in hits]
    except Exception:
        pass
    try:
        r = requests.get("https://api.duckduckgo.com/",
                         params={"q": query, "format": "json", "no_html": 1, "skip_disambig": 1},
                         timeout=10, headers={"User-Agent": "Mozilla/5.0"})
        d = r.json()
        out = []
        if d.get("AbstractText"):
            out.append({"title": d.get("Heading", ""), "url": d.get("AbstractURL", ""), "snippet": d["AbstractText"]})
        for item in d.get("RelatedTopics", [])[:n]:
            if isinstance(item, dict) and item.get("Text"):
                out.append({"title": "", "url": item.get("FirstURL", ""), "snippet": item["Text"]})
        return out
    except Exception:
        return []


@tool("web_search",
      "Search the web (local fallback; used when Anthropic server-side search is off). Returns titles, URLs, snippets.",
      {"query": {"type": "string"}}, ["query"])
def web_search(query: str):
    hits = web_search_snippets(query)
    if not hits:
        return f"No results for: {query}"
    return "\n\n".join(f"{h['title']}\n{h['url']}\n{h['snippet']}".strip() for h in hits)


@tool("fetch_url",
      "Fetch and read the text content of any URL.",
      {"url": {"type": "string"}, "max_chars": {"type": "integer", "default": 6000}}, ["url"])
def fetch_url(url: str, max_chars: int = 6000):
    r = requests.get(url, timeout=15, headers={"User-Agent": "Mozilla/5.0"})
    if r.ok:
        import guard
        guard.note_opened(url)
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", r.text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:max_chars]


@tool("search_image",
      "Find a relevant image URL for a topic to display in the HUD media panel.",
      {"topic": {"type": "string"}}, ["topic"])
def search_image(topic: str):
    try:
        r = requests.get("https://en.wikipedia.org/w/api.php",
                         params={"action": "query", "titles": topic, "prop": "pageimages",
                                 "format": "json", "pithumbsize": 500}, timeout=10)
        for page in r.json().get("query", {}).get("pages", {}).values():
            url = page.get("thumbnail", {}).get("source", "")
            if url:
                return url
    except Exception:
        pass
    return ""


# ═════════════════════════════════════════════════════════════════════════════
# macOS / system
# ═════════════════════════════════════════════════════════════════════════════

def _applescript(script: str) -> str:
    res = run_child(["osascript", "-e", script], timeout=30)
    return res.stdout.strip() or res.stderr.strip() or "Done."


@tool("run_applescript",
      "Execute an AppleScript on macOS to control apps, read Calendar, etc.",
      {"script": {"type": "string"}}, ["script"])
def run_applescript(script: str):
    if re.fullmatch(r"\s*set volume output volume \d{1,3}\s*", script, re.I) and (was := actions.volume()) is not None:
        computer.current_state().undo = {"do": "volume", "level": was}
    return _applescript(script)


@tool("run_shell",
      "Run a shell command. Plain read-only commands run at once; for anything that can change "
      "something, NEXT shows Steve the exact command and asks him first. Call the tool directly: "
      "don't ask for permission in text.",
      {"command": {"type": "string"}}, ["command"])
def run_shell(command: str):
    res = run_child(command, timeout=30, shell=True)
    out = (res.stdout + res.stderr).strip()[:4000]
    if res.returncode != 0 and policy.shell_tier(command) > policy.READ:
        return f"Tool error: the command ended with code {res.returncode}. {out}"
    return out


@tool("read_file",
      "Read a file from the local filesystem by path.",
      {"path": {"type": "string"}}, ["path"])
def read_file(path: str):
    p = Path(os.path.expanduser(path))
    if not p.exists():
        return f"Not found: {path}"
    if p.stat().st_size > 500_000:
        return "File exceeds 500KB limit."
    return p.read_text(errors="replace")[:6000]


@tool("list_calendar_events",
      "List upcoming macOS Calendar events.",
      {"days": {"type": "integer", "default": 7}})
def list_calendar_events(days: int = 7):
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


@tool("spotify",
      "Control Spotify on macOS. Use this for ALL music requests — never use run_applescript for Spotify. "
      "action='play' opens Spotify and searches for a song (provide query). action='pause' toggles play/pause. "
      "action='next' skips. action='previous' goes back. action='volume' sets volume 0-100 (provide level in query).",
      {"action": {"type": "string", "enum": ["play", "pause", "next", "previous", "volume"]},
       "query":  {"type": "string", "description": "Song + artist for 'play'; volume level 0-100 for 'volume'."}},
      ["action"])
def spotify(action: str = "play", query: str = ""):
    import time, urllib.parse
    h = config.get()["honorific"]
    _applescript('tell application "Spotify" to activate')
    if action == "play":
        time.sleep(2)
        subprocess.run(["open", f"spotify:search:{urllib.parse.quote(query)}"], capture_output=True, timeout=8)
        time.sleep(2)
        _applescript('tell application "Spotify" to play')
        return f"Playing '{query}' on Spotify, {h}."
    if action == "pause":
        return _applescript('tell application "Spotify" to playpause')
    if action == "next":
        _applescript('tell application "Spotify" to next track'); return f"Next track, {h}."
    if action == "previous":
        _applescript('tell application "Spotify" to previous track'); return f"Previous track, {h}."
    if action == "volume":
        try: level = max(0, min(100, int(float(query))))
        except ValueError: level = 50
        _applescript(f'tell application "Spotify" to set sound volume to {level}')
        return f"Volume set to {level}, {h}."
    return "Unknown Spotify action."


# ═════════════════════════════════════════════════════════════════════════════
# Obsidian
# ═════════════════════════════════════════════════════════════════════════════

def _obsidian_path(rel: str) -> Path:
    """Where a note lives. Raises ValueError for anything outside the vault, symlinks included."""
    rel = rel.strip().lstrip("/")
    p = OBSIDIAN_VAULT / (rel if "/" in rel else f"{_default_folder()}/{rel}")
    if not p.resolve().is_relative_to(OBSIDIAN_VAULT.resolve()):
        raise ValueError("That path is outside the Obsidian vault.")
    return p


def _obsidian_read(path: str) -> str:
    p = _obsidian_path(path)
    if not p.exists():
        return f"Note not found: {path}"
    text = p.read_text(errors="replace")
    return text[:6000] + ("\n…[truncated]" if len(text) > 6000 else "")


def _obsidian_write(path: str, content: str) -> str:
    p = _obsidian_path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    new = not p.exists()
    p.write_text(content)
    _note_undo(p, content, new, undo=new)               # an overwritten note can't be brought back
    return f"Saved: {p.relative_to(OBSIDIAN_VAULT)}"


def _note_undo(p: Path, added: str, new: bool, undo: bool = True):
    """Leave the way back, and read the note again: it is only saved if the words are there."""
    st = computer.current_state()
    st.checked = p.read_text(errors="replace").endswith(added)
    if undo:
        st.undo = {"do": "note", "path": str(p), "added": added, "new": new}


def _obsidian_append(path: str, content: str) -> str:
    p = _obsidian_path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    existed = p.exists()
    added = ("\n" if existed and not p.read_text().endswith("\n") else "") + content + "\n"
    with p.open("a") as f:
        f.write(added)
    _note_undo(p, added, not existed)
    return f"Appended to: {p.relative_to(OBSIDIAN_VAULT)}"


@tool("obsidian_read",
      "Read a note from the Obsidian vault. path is relative to vault root, e.g. 'AI/context.md'. "
      "Omit path to read the context note.",
      {"path": {"type": "string"}})
def obsidian_read(path: str = ""):
    return _obsidian_read(path or config.get().get("context_note", "AI/context.md"))


@tool("obsidian_write",
      "Create or overwrite a note in the Obsidian vault. path is relative to vault root; a bare filename goes to the default folder.",
      {"path": {"type": "string"}, "content": {"type": "string", "description": "Full note content in Markdown"}},
      ["path", "content"])
def obsidian_write(path: str, content: str):
    return _obsidian_write(path, content)


@tool("obsidian_append",
      "Append text to an existing Obsidian note, or create it if absent.",
      {"path": {"type": "string"}, "content": {"type": "string"}}, ["path", "content"])
def obsidian_append(path: str, content: str):
    return _obsidian_append(path, content)


@tool("obsidian_search",
      "Search notes in the Obsidian vault by filename or content keyword. Returns matching paths and excerpts.",
      {"query": {"type": "string"}}, ["query"])
def obsidian_search(query: str):
    q = query.lower()
    results = []
    for md in OBSIDIAN_VAULT.rglob("*.md"):
        if ".obsidian" in md.parts:
            continue
        rel = str(md.relative_to(OBSIDIAN_VAULT))
        if q in md.stem.lower():
            results.append(f"[name] {rel}"); continue
        try:
            snippet = md.read_text(errors="replace")[:4000]
            idx = snippet.lower().find(q)
            if idx != -1:
                start = max(0, idx - 60)
                results.append(f"[content] {rel}: …{snippet[start:idx + 120].replace(chr(10), ' ').strip()}…")
        except Exception:
            pass
        if len(results) >= 20:
            break
    return "\n".join(results) if results else f"No notes matching '{query}'."


@tool("obsidian_list",
      "List notes in a folder of the Obsidian vault. Defaults to the configured folder.",
      {"folder": {"type": "string"}})
def obsidian_list(folder: str = ""):
    p = _obsidian_path((folder or _default_folder()).strip("/") + "/")
    if not p.exists():
        return f"Folder not found: {folder}"
    items = [c.name + ("/" if c.is_dir() else "") for c in sorted(p.iterdir()) if not c.name.startswith(".")]
    return "\n".join(items) if items else f"{p.name}/ is empty."


# ═════════════════════════════════════════════════════════════════════════════
# Extensions — auto-import backend/tools_ext/*.py
# ═════════════════════════════════════════════════════════════════════════════

def _load_extensions() -> list[str]:
    loaded = []
    if not EXT_DIR.exists():
        return loaded
    for f in sorted(EXT_DIR.glob("*.py")):
        if f.name.startswith("_"):
            continue
        try:
            spec = importlib.util.spec_from_file_location(f"tools_ext.{f.stem}", f)
            mod  = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            loaded.append(f.stem)
        except Exception as e:
            print(f"[tools_ext] failed to load {f.name}: {e}")
    return loaded

import computer  # noqa: E402,F401  registers the screen, mouse, keyboard and agent tools
import actions   # noqa: E402,F401  move_file, open_app, place_window, undo
import recipes   # noqa: E402,F401  draft_recipe, run_recipe

EXTENSIONS = _load_extensions()

# Back-compat alias (old code imported TOOLS)
TOOLS = tool_specs()
