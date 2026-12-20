"""
Instant commands: phrases NEXT acts on itself, without the LLM and without
saving anything to memory. See docs/notch-stealth-contract.md (sections 4, 5).

handle(text) is the only thing the chat routes need.
"""
from . import mode
from .mode import router
from .parser import match

__all__ = ["handle", "match", "router", "mode", "sse_events"]

STEALTH_OFF_REPLY = "Stealth off."


def handle(text: str) -> dict | None:
    """If text is a command, carry it out and return a /chat-shaped result. Else None."""
    cmd = match(text)
    if cmd is None:
        return None
    reply = ""
    if cmd["command"] == "stealth":
        mode.mirror.set(cmd["value"])
        if not cmd["value"]:
            reply = STEALTH_OFF_REPLY
    # HUD commands change nothing here: the desktop client that gets the event acts on it.
    return {"reply": reply, "tools": [], "media": None, "command": cmd}


def sse_events(result: dict) -> list[dict]:
    """The same result as /chat/stream events."""
    return [{"type": "command", **result["command"]}, {"type": "done", **result}]
