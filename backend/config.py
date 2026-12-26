"""
NEXT runtime configuration.

Layering (later wins):
  1. DEFAULTS below
  2. config.json next to this file  (editable by hand, by the /config API,
     or by NEXT itself via the update_config tool)
  3. NEXT_* environment variables    (e.g. NEXT_MODEL=claude-sonnet-5)

Every read goes through get() so edits apply on the very next request —
no restart needed. config.json is re-read whenever its mtime changes.
"""
import json
import os
from pathlib import Path

CONFIG_PATH = Path(__file__).parent / "config.json"

DEFAULTS: dict = {
    # ── Model ────────────────────────────────────────────────────────────────
    "model":            "claude-opus-5",
    "effort":           "medium",       # low | medium | high | xhigh | max
    "max_tokens":       8192,
    "thinking_display": "summarized",   # summarized streams think-out-loud events | omitted
    "max_tool_rounds":  12,             # per reply; modes may raise this via front matter
    "prompt_cache":     True,

    # ── Persona (substituted into system_prompt.md placeholders) ─────────────
    "assistant_name":   "NEXT",
    "callsign":         "Nex",
    "honorific":        "sir",
    "user_name":        "Steve",

    # ── Conversation ─────────────────────────────────────────────────────────
    "history_messages": 20,             # prior turns sent as context
    "default_mode":     "normal",

    # ── Tools ────────────────────────────────────────────────────────────────
    "server_web_tools":     True,       # Anthropic-hosted web_search / web_fetch
    "web_search_max_uses":  5,
    "disabled_tools":       [],         # tool names to hide from the model

    # ── Bubbles (docs/overlay-spec.md section 5) ─────────────────────────────
    "bubble_model":     None,           # None: use "model". A faster one makes bubbles appear sooner
    "hover_teaching":   False,          # hold Option and keep the pointer still
    "bubble_speak":     False,          # read bubbles aloud
    # Never read, pictured or explained: app names, bundle IDs, or websites such as "kbstar.com"
    "excluded_apps":    ["com.apple.Passwords", "com.apple.keychainaccess", "1Password", "Bitwarden", "LastPass",
                         "Dashlane", "Keeper Password Manager", "Enpass", "KeePassXC"],

    # ── Guardian (docs/overlay-spec.md section 3) ───────────────────────────
    "guard":            True,

    # ── Recipes (docs/overlay-spec.md section 4) ─────────────────────────────
    "recipes":          True,           # False: no trigger starts anything, and none can be run

    # ── Theses (docs/overlay-spec.md section 8). Counted by thesis/run.py ────
    "thesis":              True,        # False: none can be started or resumed
    "thesis_max_minutes":  45,
    "thesis_max_searches": 60,
    "thesis_max_reads":    25,
    "thesis_dry_searches": 3,           # stop searching after this many with no new source
    "thesis_budget_usd":   None,        # dollars for one thesis. None: none can start until Steve sets it
    "thesis_model":        None,        # None: use "model"
    "model_prices":        {},          # {"<model>": {"input": $, "output": $}, "web_search_per_1000": $}, copied by Steve

    # ── Voice ────────────────────────────────────────────────────────────────
    "tts_engine":       "kokoro",     # kokoro (local) | edge (Microsoft neural voices; also used as fallback)
    "tts_voice":        "bm_daniel",
    "tts_speed":        1.05,
    "tts_edge_voice":   "en-GB-RyanNeural",
    "tts_edge_rate":    "+8%",
    "tts_edge_pitch":   "-5Hz",
    "whisper_model":    "small.en",   # base.en is fast but weak on technical vocabulary
    "stt_engine":       "browser",    # browser (Chrome, instant) | whisper (local, vocabulary-aware)
    "stt_vocabulary":   ["decoherence"],   # terms the recognizer should expect (biases Whisper, fuzzy-fixes browser)
    "stt_corrections":  {},                # exact fixes, heard → meant, e.g. {"co-herence": "decoherence"}

    # ── Memory / Obsidian ────────────────────────────────────────────────────
    "obsidian_folder":  "AI",
    "context_note":     "AI/context.md",
    "memory_note":      "AI/memory.md", # long-term facts, injected into system prompt
}

# Keys that may be overridden by environment: NEXT_<KEY_UPPER>
_ENV_KEYS = ("model", "effort", "max_tokens", "history_messages",
             "server_web_tools", "tts_engine", "tts_voice", "tts_edge_voice",
             "whisper_model", "stt_engine")

_cache: dict = {}
_mtime: float = -1.0


def _coerce(key: str, raw: str):
    d = DEFAULTS.get(key)
    if isinstance(d, bool):
        return raw.strip().lower() in ("1", "true", "yes", "on")
    if isinstance(d, int):
        try: return int(raw)
        except ValueError: return d
    if isinstance(d, float):
        try: return float(raw)
        except ValueError: return d
    return raw


def _load() -> dict:
    cfg = dict(DEFAULTS)
    if CONFIG_PATH.exists():
        try:
            cfg.update(json.loads(CONFIG_PATH.read_text() or "{}"))
        except Exception:
            pass
    for k in _ENV_KEYS:
        v = os.getenv(f"NEXT_{k.upper()}")
        if v is not None:
            cfg[k] = _coerce(k, v)
    return cfg


def get() -> dict:
    """Return the merged config, re-reading config.json if it changed."""
    global _cache, _mtime
    try:
        m = CONFIG_PATH.stat().st_mtime if CONFIG_PATH.exists() else 0.0
    except OSError:
        m = 0.0
    if m != _mtime or not _cache:
        _cache, _mtime = _load(), m
    return _cache


def update(patch: dict) -> dict:
    """Merge patch into config.json. Unknown keys are allowed (extensions)."""
    global _mtime
    current = {}
    if CONFIG_PATH.exists():
        try: current = json.loads(CONFIG_PATH.read_text() or "{}")
        except Exception: current = {}
    for k, v in patch.items():
        if v is None:
            current.pop(k, None)     # None resets a key to its default
        else:
            current[k] = v
    CONFIG_PATH.write_text(json.dumps(current, indent=2, ensure_ascii=False) + "\n")
    _mtime = -1.0                    # force reload
    return get()
