"""
Phrase matching for instant commands. Pure: no side effects.

Only a WHOLE utterance matches, so "how does stealth mode work" or "open the
menu for that restaurant" still reach the LLM.
"""
import re

import config

_LEAD   = ("hey", "ok", "okay", "please", "now", "can you", "could you", "would you", "will you")
_TRAIL  = ("please", "now", "for me", "thanks", "thank you")
_STEALTH = r"(?:the )?stealth(?: mode)?"
_HUD     = r"(?:me )?(?:(?:the|your|my) )?(?:menu|dashboard|hud|panel|full window)"

_GRAMMAR = [
    ("stealth", True, rf"stealth mode|stealth(?: mode)? on"
                      rf"|go (?:(?:in|into|to) )?{_STEALTH}|switch to {_STEALTH}"
                      rf"|turn on {_STEALTH}|turn {_STEALTH} on"
                      rf"|(?:enable|activate|enter) {_STEALTH}"),
    # "stealth of" is how speech-to-text often writes "stealth off"
    ("stealth", False, rf"stealth(?: mode)? (?:off|of)"
                       rf"|turn off {_STEALTH}|turn {_STEALTH} off"
                       rf"|(?:exit|leave|disable|deactivate|stop) {_STEALTH}"),
    ("hud", True,  rf"(?:open|show|bring up) {_HUD}"),
    ("hud", False, rf"(?:hide|close) {_HUD}"),       # not "close next": that shuts NEXT down
]
_GRAMMAR = [(c, v, re.compile(p)) for c, v, p in _GRAMMAR]


def _normalise(text: str) -> str:
    text = re.sub(r"['’]", "", text.lower())
    text = " ".join(re.sub(r"[^\w\s]|_", " ", text).split())
    return re.sub(r"\bh u d\b", "hud", text)


def _names() -> list[str]:
    cfg = config.get()
    return [n for n in {"next", _normalise(str(cfg.get("assistant_name") or "")),
                        _normalise(str(cfg.get("callsign") or ""))} if n]


def _strip(text: str, words, lead: bool) -> str:
    """Drop any run of the given words from one end, always leaving something."""
    while True:
        for w in words:
            if lead and text.startswith(w + " "):
                text = text[len(w) + 1:]
                break
            if not lead and text.endswith(" " + w):
                text = text[:-len(w) - 1]
                break
        else:
            return text


def match(text: str) -> dict | None:
    """{"command": "stealth"|"hud", "value": bool}, or None if this is ordinary chat."""
    if not text or len(text) > 120:
        return None
    names = _names()
    said  = _strip(_normalise(text), (*_LEAD, *names), lead=True)
    said  = _strip(said, _TRAIL, lead=False)
    if said in {f"open {n}" for n in names}:
        return {"command": "hud", "value": True}
    said  = _strip(said, (*_TRAIL, *names), lead=False)      # "stealth on, Next"
    for command, value, pattern in _GRAMMAR:
        if pattern.fullmatch(said):
            return {"command": command, "value": value}
    return None
