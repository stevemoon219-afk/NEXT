"""
/api/mode: the backend's in-memory mirror of stealth mode.

Electron main owns the real value; it POSTs here and long-polls for changes
made by typed or spoken commands.
"""
import asyncio
import secrets
import signal
import threading

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

WAIT_SECONDS = 25.0
_TICK        = 0.5      # how often a pending wait checks that its client is still there


class Mirror:
    """Use only from the event loop."""

    def __init__(self):
        self.stealth = False
        self.rev     = 0
        self.boot    = secrets.token_hex(8)
        self.closing = False
        self._changed = asyncio.Event()

    def state(self) -> dict:
        return {"stealth": self.stealth, "rev": self.rev, "boot": self.boot}

    def _wake(self):
        self._changed.set()
        self._changed = asyncio.Event()     # later waiters start fresh

    def set(self, value) -> dict:
        new = (not self.stealth) if value == "toggle" else bool(value)
        if new != self.stealth:
            self.stealth = new
            self.rev += 1
            self._wake()
        return self.state()

    def close(self):
        """Release every waiter: the server is going down."""
        self.closing = True
        self._wake()

    async def wait(self, rev: int, boot: str | None, timeout: float | None = None, gone=None) -> dict:
        """Return once (rev, boot) is out of date, on timeout, or when gone() says the client left."""
        loop = asyncio.get_running_loop()
        end  = loop.time() + (WAIT_SECONDS if timeout is None else timeout)
        while not self.closing and rev == self.rev and boot in (None, self.boot):
            left = end - loop.time()
            if left <= 0 or (gone and await gone()):
                break
            if rev != self.rev or self.closing:     # changed while gone() was awaited
                break
            try:
                await asyncio.wait_for(self._changed.wait(), min(_TICK, left))
            except asyncio.TimeoutError:
                pass
        return self.state()


mirror = Mirror()
router = APIRouter()
_hooked = False


def _release_on_shutdown():
    """Uvicorn waits for open requests before it stops (and before lifespan shutdown
    runs), so a pending poll would hold up every --reload. Chain onto its signal
    handlers to let the polls go first."""
    global _hooked
    if _hooked or threading.current_thread() is not threading.main_thread():
        return
    _hooked = True
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        previous = signal.getsignal(sig)
        if not callable(previous):
            continue

        def handler(signum, frame, previous=previous):
            if not loop.is_closed():
                loop.call_soon_threadsafe(mirror.close)
            previous(signum, frame)

        signal.signal(sig, handler)


@router.get("/api/mode")
async def get_mode(request: Request, wait: int | None = None, boot: str | None = None):
    if wait is None:
        return mirror.state()
    _release_on_shutdown()
    return await mirror.wait(wait, boot, gone=request.is_disconnected)


@router.post("/api/mode")
async def post_mode(request: Request):
    try:
        value = (await request.json())["stealth"]
    except Exception:
        value = None
    if not (isinstance(value, bool) or value == "toggle"):
        return JSONResponse({"error": 'body must be {"stealth": true | false | "toggle"}'}, status_code=400)
    return mirror.set(value)
