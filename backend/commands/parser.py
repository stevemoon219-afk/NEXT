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
    ("explain", True, r"what is this|whats this|explain this|what am i pointing at"),
    ("tour",    True, r"teach me this screen|show me around|how do i use this app"),
    ("tutor",   True, r"open (?:the )?(?:tutor|big bubble)"),
    ("hover",   True,  r"hover teaching on|turn (?:on hover teaching|hover teaching on)"),
    ("hover",   False, r"hover teaching (?:off|of)|turn (?:off hover teaching|hover teaching off)"),
    ("undo",    False, r"undo|undo (?:that|it|this|the last (?:one|thing|step|action))|take that back"),
    ("undo",    True,  r"undo (?:all|all of (?:that|it|this)|everything|the whole (?:thing|task)|everything you (?:just )?did)"),
    ("record",  True,  r"watch me(?: do (?:this|it|that))?|record (?:a|this|a new|the) (?:recipe|task)|record this|learn this from me"),
    ("record",  False, r"(?:stop|finish|end) (?:the )?recording|(?:im )?done recording"),
    ("recipes", True,  r"(?:open|show)(?: me)? (?:the |my )?recipes?"),
    ("theses",  True,  r"(?:open|show)(?: me)? (?:the |my )?(?:theses|thesis(?: page)?)"),
    ("clear",   True, r"(?:clear|close) (?:the |all )?bubbles?"),
    ("hud", False, rf"(?:hide|close) {_HUD}"),       # not "close next": that shuts NEXT down
]
_RUN = re.compile(r"(?:run|start) (?:the |my )?recipe (.+)|(?:run|start) (?:the |my )?(.+) recipe")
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


_STEPS = {"next": "next", "next one": "next", "next stop": "next", "continue": "next", "keep going": "next",
          "back": "back", "go back": "back", "previous": "back",
          "stop": "close", "stop the tour": "close", "end the tour": "close", "close the tour": "close"}


def tour_step(text: str) -> str | None:
    """During a guided tour: "next", "back" or "close"."""
    said = _strip(_normalise(text or ""), _TRAIL, lead=False)
    return _STEPS.get(said) or _STEPS.get(_strip(said, _names(), lead=True))


_THESIS  = re.compile(r"(?:(?:develop|write|create|make|build|research) (?:me )?(?:a|your own|your)(?: new)? thesis (?:about|on)|develop your own position on)\s+(?P<create>.{3,500})"
                      r"|analy[sz]e (?:this|the following) thesis\s*[:\-—–]\s*(?P<analyze>.{20,20000})", re.I | re.S)


def thesis(text: str) -> dict | None:
    """“Develop a thesis about X” and “Analyze this thesis: ...”. The words after it are kept as he wrote them."""
    text = (text or "").strip()
    lead = "|".join(map(re.escape, sorted({*_LEAD, *_names()}, key=len, reverse=True)))
    m = _THESIS.fullmatch(re.sub(rf"^(?:(?:{lead})\b[\s,.!:]*)+", "", text, flags=re.I))
    if not m:
        return None
    mode = m.lastgroup
    said = m[mode].strip()
    if mode == "create":
        said = re.sub(r"[\s,]*\b(?:please|for me|thanks|thank you)[.!]*$", "", said, flags=re.I).rstrip(" .!")
    return {"command": "thesis", "value": True, "mode": mode, "text": said} if len(said) > 2 else None


def match(text: str) -> dict | None:
    """{"command": "stealth"|"hud"|"explain"|"tour"|"tutor"|"hover"|"undo"|"record"|"recipes"|"clear", "value": bool}, or None
    if this is ordinary chat."""
    if not text or len(text) > 120:
        return None
    names = _names()
    said  = _strip(_normalise(text), (*_LEAD, *names), lead=True)
    said  = _strip(said, _TRAIL, lead=False)
    if said in {f"open {n}" for n in names}:
        return {"command": "hud", "value": True}
    said  = _strip(said, (*_TRAIL, *names), lead=False)      # "stealth on, Next"
    if (m := _RUN.fullmatch(said)):
        return {"command": "recipe", "value": True, "name": m[1] or m[2]}
    for command, value, pattern in _GRAMMAR:
        if pattern.fullmatch(said):
            return {"command": command, "value": value}
    return None
