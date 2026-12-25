"""
Instant commands: phrases NEXT acts on itself, without the LLM and without
saving anything to memory. See docs/notch-stealth-contract.md (sections 4, 5).

handle(text) is the only thing the chat routes need.
"""
import config

from . import mode
from .mode import router
from .parser import match, tour_step

__all__ = ["handle", "match", "router", "mode", "sse_events"]

STEALTH_OFF_REPLY = "Stealth off."


MAC_ONLY_REPLY = "That works only on the Mac itself."
NO_TUTOR_REPLY = "The tutor isn't built yet. Small bubbles work: point at something and ask what it is."


def handle(text: str, remote: bool = False, images: bool = False) -> dict | None:
    """If text is a command, carry it out and return a /chat-shaped result. Else None.

    remote: it came from the phone. images: a photo is attached, so "what is this" is about the photo.
    """
    import explain
    if not remote and explain.tour_active() and (step := tour_step(text)):
        item = explain.current()
        # "Next" is also the way out of the last stop.
        explain.act(item.id, step) or (step == "next" and explain.act(item.id, "close"))
        return _result({"command": "tour", "value": step != "close"})
    cmd = match(text)
    if cmd is None:
        return None
    name, value, reply = cmd["command"], cmd["value"], ""
    if name in ("explain", "tour") and (remote or images):
        return None                          # about the conversation or the photo, not the Mac's screen
    if name in ("tutor", "hover", "clear") and remote:
        return _result(cmd, MAC_ONLY_REPLY)
    if name == "stealth":
        mode.mirror.set(value)
        if not value:
            reply = STEALTH_OFF_REPLY
    elif name == "explain":
        explain.start("selection")
    elif name == "tour":
        explain.start("tour")
    elif name == "tutor":
        reply = NO_TUTOR_REPLY
    elif name == "clear":
        explain.clear()
    elif name == "hover":
        config.update({"hover_teaching": value})
        reply = "Hover teaching is on. Hold Option and keep the pointer still." if value else "Hover teaching is off."
    # HUD commands change nothing here: the desktop client that gets the event acts on it.
    return _result(cmd, reply)


def _result(cmd: dict, reply: str = "") -> dict:
    return {"reply": reply, "tools": [], "media": None, "command": cmd}


def sse_events(result: dict) -> list[dict]:
    """The same result as /chat/stream events."""
    return [{"type": "command", **result["command"]}, {"type": "done", **result}]
