"""
One versioned channel that the Electron overlay windows read: bubbles, approvals, shields.

Electron main long-polls GET /api/overlay (the same idea as computer.Cursors). Each item has
id, kind (teach, tour, disagree, warn, lock, approve), display_id, target, body and actions.
"""
import asyncio
import contextlib
import secrets
import threading

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

CAPTURE_WAIT = 0.15         # how long a screenshot waits for the bubbles to hide


class Channel:
    def __init__(self):
        self.cv, self.version, self.state = threading.Condition(), 0, {}

    def set(self, key, value):                 # value None removes the item
        with self.cv:
            if self.state.get(key) == value:
                return
            if value is None:
                self.state.pop(key, None)
            else:
                self.state[key] = value
            self.version += 1
            self.cv.notify_all()

    def clear(self):
        with self.cv:
            if self.state:
                self.state = {}
                self.version += 1
                self.cv.notify_all()

    def snapshot(self):
        with self.cv:
            return {"version": self.version, "state": dict(self.state)}

    def wait(self, since, timeout=20.0):
        with self.cv:
            self.cv.wait_for(lambda: self.version != since, timeout)
        return self.snapshot()


channel = Channel()
_looking, _look_lock = 0, threading.Lock()
listeners: list = []                           # called with each event body the overlay sends
_hidden: dict[str, threading.Event] = {}       # capture id -> set once the overlay has hidden


@contextlib.contextmanager
def looking():
    """While a picture of the screen is on its way to the model, the island shows an eye."""
    global _looking
    with _look_lock:
        _looking += 1
        channel.set("look", {"id": "look", "kind": "look"})
    try:
        yield
    finally:
        with _look_lock:
            _looking -= 1
            if not _looking:
                channel.set("look", None)


nothing = contextlib.nullcontext


@contextlib.contextmanager
def hidden_for_capture():
    """Hide NEXT's bubbles while it looks at the screen, so it doesn't read its own words."""
    if not any(i["kind"] not in ("look", "capture") for i in channel.snapshot()["state"].values()):
        yield
        return
    key  = "cap_" + secrets.token_hex(4)
    done = _hidden[key] = threading.Event()
    channel.set(key, {"id": key, "kind": "capture"})
    try:
        done.wait(CAPTURE_WAIT)
        yield
    finally:
        _hidden.pop(key, None)
        channel.set(key, None)


router = APIRouter()


@router.get("/api/overlay")
async def get_overlay(since: int = -1):
    if since == channel.version:
        return await asyncio.to_thread(channel.wait, since, 20.0)
    return channel.snapshot()


@router.post("/api/overlay/event")
async def post_event(request: Request):
    """{"id": ..., "type": ...}. "hidden": the overlay is off screen, so a capture may go ahead.
    "painted": a bubble is on screen. "action": a button in it was pressed. Approvals have their own route."""
    try:
        body = await request.json()
        item, kind = str(body["id"]), str(body["type"])
    except Exception:
        return JSONResponse({"error": 'body must be {"id": ..., "type": ...}'}, status_code=400)
    if kind == "hidden" and (done := _hidden.get(item)):
        done.set()
    for fn in listeners:
        await asyncio.to_thread(fn, {**body, "id": item, "type": kind})
    return {"ok": True}
