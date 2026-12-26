"""
Approvals, the action log and the emergency stop.

  * ask() shows Steve the exact action and waits for his answer. The action that runs afterwards
    is the one that was stored, never one the model sends again.
  * Every action that passes or fails the gate is logged in ~/.next/actions.db for 30 days.
  * stop() ends every run that has already started. Runs remember the stop count they began
    with, so a new request can start while an old one can never come back to life.
"""
import asyncio
import concurrent.futures
import contextlib
import json
import os
import secrets
import signal
import sqlite3
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

import config
import overlay
from policy import ASK, Decision

WAIT_SECONDS = 120.0
LOG_DAYS     = 30
BOOT         = secrets.token_hex(8)

ALLOW, DENY, TIMEOUT, STOPPED = "allow", "deny", "timeout", "stopped"


# ── Emergency stop ────────────────────────────────────────────────────────────

class Stop:
    def __init__(self):
        self.lock, self.count, self.stopped = threading.Lock(), 0, False
        self.hooks = []             # called on every stop: release the mouse, hide cursors
        self.children = set()       # running shell and AppleScript processes

    def press(self):
        with self.lock:
            self.count += 1
            self.stopped = True
            children = list(self.children)
        for p in children:
            kill_group(p)
        approvals.cancel_all()
        overlay.channel.clear()
        for fn in self.hooks:
            try:
                fn()
            except Exception as e:
                print(f"[stop] {e}", flush=True)

    def resume(self):
        with self.lock:
            self.stopped = False

    def track(self, proc, started_at: int) -> bool:
        """Remember a child process. False if a stop came in while it was starting."""
        with self.lock:
            self.children.add(proc)
            return self.count == started_at

    def forget(self, proc):
        with self.lock:
            self.children.discard(proc)


def kill_group(proc):
    try:
        os.killpg(proc.pid, signal.SIGKILL)     # children start their own group, see tools.run_child
    except (ProcessLookupError, PermissionError):
        pass


# ── Waiting for Steve ─────────────────────────────────────────────────────────

class Approvals:
    def __init__(self):
        self.lock, self.pending = threading.Lock(), {}

    async def ask(self, tool: str, decision: Decision, agent: int = 1, color: str = "#FFFFFF",
                  timeout: float | None = None) -> str:
        timeout = WAIT_SECONDS if timeout is None else timeout
        aid, answer = "apr_" + secrets.token_hex(4), concurrent.futures.Future()
        body = {"title": decision.title, "text": decision.summary, "reason": decision.reason,
                "tier": decision.tier, "tool": tool, "agent": agent, "color": color,
                "expires": int((time.time() + timeout) * 1000)}
        with self.lock:
            self.pending[aid] = {"body": body, "answer": answer}
        overlay.channel.set(aid, {"id": aid, "kind": "approve", "display_id": None, "target": None,
                                  "body": body, "actions": ["allow_once", "dont"]})
        try:
            return await asyncio.wait_for(asyncio.wrap_future(answer), timeout)
        except asyncio.TimeoutError:
            return TIMEOUT
        finally:                                # also when the client that asked has gone
            with self.lock:
                self.pending.pop(aid, None)
            overlay.channel.set(aid, None)

    def tier(self, aid: str) -> int | None:
        with self.lock:
            return self.pending[aid]["body"]["tier"] if aid in self.pending else None

    def resolve(self, aid: str, outcome: str) -> bool:
        """The first answer counts. False if it was already answered or has expired."""
        with self.lock:
            item = self.pending.pop(aid, None)
        if not item:
            return False
        try:
            item["answer"].set_result(outcome)
        except concurrent.futures.InvalidStateError:
            return False
        return True

    def cancel_all(self):
        with self.lock:
            ids = list(self.pending)
        for aid in ids:
            self.resolve(aid, STOPPED)

    def waiting(self) -> bool:
        with self.lock:
            return bool(self.pending)

    def listing(self) -> list[dict]:
        with self.lock:
            return [{"id": aid, **p["body"]} for aid, p in self.pending.items()]


approvals = Approvals()
stop      = Stop()


# ── Action log ────────────────────────────────────────────────────────────────

_SCHEMA = """CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY, ts TEXT, task_id TEXT, agent INTEGER, tool TEXT,
  inputs_json TEXT, tier INTEGER, decided_by TEXT,
  result TEXT, verified INTEGER DEFAULT 0, undo_json TEXT, undone_at TEXT
)"""
_log_lock = threading.Lock()


def log_path() -> Path:
    return Path.home() / ".next" / "actions.db"


def now() -> str:
    return datetime.now().isoformat()


def _db():
    path = log_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=2)
    db.row_factory = sqlite3.Row
    db.execute(_SCHEMA)
    os.chmod(path, 0o600)
    return db


def rows(where: str, args=(), limit: int = 50) -> list[dict]:
    """Newest first. `where` is written in code, never taken from a request."""
    try:
        with _log_lock, contextlib.closing(_db()) as db:
            return [dict(r) for r in db.execute(f"SELECT * FROM actions WHERE {where} ORDER BY ts DESC, rowid DESC LIMIT ?", (*args, limit))]
    except Exception as e:
        print(f"[actions.db] not read: {e}", flush=True)
        return []


def update(aid: str, **fields) -> bool:
    """What came of an action: result, verified, undo_json, undone_at."""
    try:
        with _log_lock, contextlib.closing(_db()) as db, db:
            db.execute(f"UPDATE actions SET {', '.join(f'{k} = ?' for k in fields)} WHERE id = ?", (*fields.values(), aid))
        return True
    except Exception as e:
        print(f"[actions.db] not updated: {e}", flush=True)
        return False


def delete_all() -> int:
    with _log_lock, contextlib.closing(_db()) as db:
        with db:
            n = db.execute("DELETE FROM actions").rowcount
        db.execute("VACUUM")
        return n


def log(tool: str, inputs: dict, decision: Decision, agent: int, decided_by: str, result: str, task_id: str = "") -> str | None:
    """The ID of the new row, or None if it could not be saved. Never raises: a full disk must not turn into a second problem."""
    if tool == "type_text":                     # what was typed is private; its length is enough
        inputs = {"text": f"({len(str(inputs.get('text', '')))} characters)"}
    try:
        aid = "act_" + secrets.token_hex(6)
        with _log_lock, contextlib.closing(_db()) as db, db:
            db.execute("DELETE FROM actions WHERE ts < ?", ((datetime.now() - timedelta(days=LOG_DAYS)).isoformat(),))
            db.execute("INSERT INTO actions (id, ts, task_id, agent, tool, inputs_json, tier, decided_by, result) "
                       "VALUES (?,?,?,?,?,?,?,?,?)",
                       (aid, now(), task_id, agent, tool, json.dumps(inputs, ensure_ascii=False, default=str)[:4000],
                        decision.tier, decided_by, result[:500]))
        return aid
    except Exception as e:
        print(f"[actions.db] not logged: {e}", flush=True)
        return None


# ── Routes ────────────────────────────────────────────────────────────────────
# main.py's middleware sets request.state.remote and request.state.token_ok. Without it both
# checks fail closed.

router = APIRouter()


def _remote(request: Request) -> bool:
    return getattr(request.state, "remote", True)


def _may_answer(request: Request) -> bool:
    if getattr(request.state, "token_ok", False):
        return True
    return not _remote(request) and "electron/" in request.headers.get("user-agent", "").lower()


@router.get("/api/approvals")
async def list_approvals(request: Request):
    remote = _remote(request)
    return {"approvals": [{**a, "can_approve": not (remote and a["tier"] > ASK)} for a in approvals.listing()]}


@router.post("/api/approvals/{aid}")
async def answer_approval(aid: str, request: Request):
    if not _may_answer(request):
        return JSONResponse({"error": "Only the NEXT app or your signed-in phone can answer this."}, status_code=403)
    try:
        allow = (await request.json())["allow"]
    except Exception:
        allow = None
    if not isinstance(allow, bool):
        return JSONResponse({"error": 'body must be {"allow": true | false}'}, status_code=400)
    tier = approvals.tier(aid)
    if tier is None:
        return JSONResponse({"error": "This request was already answered or has expired."}, status_code=404)
    if allow and tier > ASK and _remote(request):
        return JSONResponse({"error": "High-risk actions can only be approved on the Mac."}, status_code=403)
    if not approvals.resolve(aid, ALLOW if allow else DENY):
        return JSONResponse({"error": "This request was already answered or has expired."}, status_code=404)
    return {"ok": True}


@router.post("/api/control/stop")
async def control_stop():
    stop.press()
    return {"ok": True, "stopped": True}


@router.post("/api/control/resume")
async def control_resume():
    stop.resume()
    return {"ok": True, "stopped": False}


APP_GONE = 5.0              # the app asks for a heartbeat every second; without one for this long, it's closed
_last_beat = float("-inf")


def app_open() -> bool:
    """Is the NEXT app on this Mac running? The backend goes on without it, for the phone."""
    return time.monotonic() - _last_beat < APP_GONE


@router.get("/api/control/heartbeat")
async def heartbeat(request: Request):
    global _last_beat
    import guard
    if not request.state.remote:
        _last_beat = time.monotonic()
    return {"pid": os.getpid(), "stopped": stop.stopped, "boot": BOOT,
            "hover": bool(config.get().get("hover_teaching")), "guard": guard.status()}
