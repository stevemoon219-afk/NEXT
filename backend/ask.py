"""
Task bubbles: short notes and questions about work NEXT is doing. "You took over. Resume?",
"Where does this file go?", "Moved 3 files. Undo".

Approvals are separate (approvals.py): they decide whether an action may run. Answers here come
through /api/overlay/event, which only this Mac can call and no tool may reach (policy.PROTECTED).
"""
import asyncio
import concurrent.futures
import secrets
import threading

import approvals
import overlay

_lock = threading.Lock()
_open: dict[str, dict] = {}         # item id -> {"done": fn(option or None), "blocks": bool}


def post(title: str, text: str = "", options=(), *, lines=(), on_answer=None, blocks=False, asked=True,
         look="note", word="NEXT", agent: int = 0, color: str = "", seconds: float | None = None, key: str = "") -> str:
    """Show a bubble. options: [(id, label), ...], the first is the main one. blocks: while it is open,
    no agent may click, so a click can't land on it. key: replaces the bubble with the same key."""
    tid = "task_" + (key or secrets.token_hex(4))
    close(tid)
    with _lock:
        _open[tid] = {"done": on_answer, "blocks": blocks}
    overlay.channel.set(tid, {
        "id": tid, "kind": "task", "asked": asked, "display_id": None, "target": None,
        "body": {"title": title, "text": text, "lines": list(lines), "look": look, "word": word, "agent": agent,
                 "color": color, "options": [{"id": o, "label": label} for o, label in options]},
        "actions": [o for o, _ in options] + ([] if blocks or look == "rec" else ["close"])})
    if seconds:
        t = threading.Timer(seconds, close, (tid,))
        t.daemon = True
        t.start()
    return tid


def _finish(tid: str, answer: str | None):
    with _lock:
        item = _open.pop(tid, None)
    if item is None:
        return
    overlay.channel.set(tid, None)
    if item["done"]:
        item["done"](answer)


def close(tid: str):
    _finish(tid, None)


def close_all():
    for tid in list(_open):
        close(tid)


def waiting() -> bool:
    with _lock:
        return any(i["blocks"] for i in _open.values())


async def ask(title: str, text: str, options, *, timeout: float, **kw) -> str | None:
    """The option Steve chose, or None if he didn't answer in time."""
    answer = concurrent.futures.Future()

    def done(option):
        if not answer.done():
            answer.set_result(option)
    tid = post(title, text, options, on_answer=done, blocks=True, look="ask", **kw)
    try:
        return await asyncio.wait_for(asyncio.wrap_future(answer), timeout)
    except asyncio.TimeoutError:
        return None
    finally:
        close(tid)


def _on_event(e: dict):
    if e["type"] != "action" or e["id"] not in _open:
        return
    item = overlay.channel.snapshot()["state"].get(e["id"])
    action = str(e.get("action") or "")
    if item and action in item["actions"]:
        _finish(e["id"], action)


overlay.listeners.append(_on_event)
approvals.stop.hooks.append(close_all)
