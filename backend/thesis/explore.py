"""
Explore: NEXT picks its own question and writes a private draft. Off until Steve turns it on.

It starts at most one project in seven days, at a set time or when the Mac hasn't been used for a while, and only
while the NEXT app is open. Every limit of an ordinary thesis applies, because it is one: run.py counts them.
A draft stays in ~/.next/theses. Only Steve's click copies it to Obsidian.

The settings are Steve's: they are in ~/.next/theses/explore.json, change only through this Mac's own page, and no tool may reach them.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import sqlite3
import threading
import time
from datetime import datetime, timedelta

from fastapi import APIRouter, Request

import approvals
import ask
import config

from . import run, store

DAYS    = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
EVERY   = 7                 # days between two projects
LATE    = 3600.0            # a set time still counts this long after it, for a Mac that was asleep
TICK    = 30.0
RETRY   = 1800.0            # after a start that failed, not again before this
DEFAULT = {"on": False, "when": "time", "day": "sat", "at": "10:00", "idle_minutes": 30, "interests": ""}

_lock = threading.Lock()


# ── Settings ──────────────────────────────────────────────────────────────────

def _path():
    return store.home() / "explore.json"


def _problem(s: dict) -> str:
    if not isinstance(s.get("on"), bool) or s.get("when") not in ("time", "idle") or s.get("day") not in DAYS:
        return "on is true or false, when is time or idle, and day is mon to sun."
    if not isinstance(s.get("at"), str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", s["at"]):
        return "Give the time as HH:MM."
    if type(s.get("idle_minutes")) is not int or not 5 <= s["idle_minutes"] <= 600:
        return "The Mac has to be unused for 5 to 600 minutes."
    if not isinstance(s.get("interests"), str) or len(s["interests"]) > 1000:
        return "Describe your interests in at most 1,000 characters."
    if s["on"] and len(s["interests"].strip()) < 3:
        return "Write what interests you first. NEXT picks its question from that."
    return ""


def settings() -> dict:
    """A file that is missing or damaged means off."""
    try:
        s = {**DEFAULT, **json.loads(_path().read_text(encoding="utf-8"))}
        return {k: s[k] for k in (*DEFAULT, "since") if k in s} if not _problem(s) else dict(DEFAULT)
    except (OSError, ValueError, TypeError):
        return dict(DEFAULT)


def save(new: dict) -> dict:
    with _lock:
        old = settings()
        s = {**old, **{k: new[k] for k in DEFAULT if k in new}}
        if (why := _problem(s)):
            raise run.Refused(why, 400)
        if s["on"]:
            run.usable()                                # no budget, no price or theses off: it can't be turned on
            if not old["on"] or any(s[k] != old[k] for k in ("when", "day", "at")):
                s["since"] = time.time()                # a time that has already passed today doesn't start it
        _path().parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        tmp = _path().with_suffix(".tmp")
        tmp.write_text(json.dumps(s, ensure_ascii=False, indent=1), encoding="utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(_path())
        return s


# ── When ──────────────────────────────────────────────────────────────────────

def idle_seconds() -> float:
    """How long nobody has touched the keyboard or the mouse. What was typed isn't read."""
    import Quartz
    return Quartz.CGEventSourceSecondsSinceLastEventType(Quartz.kCGEventSourceStateHIDSystemState, Quartz.kCGAnyInputEventType)


def last() -> datetime | None:
    """When the last project started, however it ended: a cancelled one counts too."""
    t = store.last_of("explore")
    return datetime.fromisoformat(t) if t else None


def _free_from(before: datetime | None) -> datetime | None:
    """Seven full days after the last start."""
    return before + timedelta(days=EVERY) if before else None


def _slot(s: dict, now: datetime) -> datetime:
    """This week's set time that has passed last."""
    h, m = map(int, s["at"].split(":"))
    d = now.replace(hour=h, minute=m, second=0, microsecond=0) - timedelta(days=(now.weekday() - DAYS.index(s["day"])) % 7)
    return d if d <= now else d - timedelta(days=7)


def due(s: dict, now: datetime, before: datetime | None, idle: float) -> bool:
    if not s["on"] or (before and now < _free_from(before)):
        return False
    if s["when"] == "idle":
        return idle >= 60 * s["idle_minutes"]
    slot = _slot(s, now)
    return (now - slot).total_seconds() <= LATE and slot.timestamp() >= s.get("since", 0)


def plan(s: dict, now: datetime, before: datetime | None) -> str:
    """What happens next, in words for the page."""
    if not s["on"]:
        return "Off."
    free = _free_from(before)
    day = lambda d: f"{d:%A}, {d:%B} {d.day}"
    if s["when"] == "idle":
        start = f"when the Mac hasn’t been used for {s['idle_minutes']} minutes"
        return f"From {day(free)}, {start}." if free and free > now else f"Next: {start}."
    at = _slot(s, now) + timedelta(days=7)
    while free and at + timedelta(seconds=LATE) < free:
        at += timedelta(days=7)
    return f"Next: {day(at)} at {s['at']}."


# ── The clock ─────────────────────────────────────────────────────────────────

class Clock:
    def __init__(self):
        self.not_before = 0.0       # after a failed start
        self.trouble = ""           # why the last one didn't start

    async def tick(self) -> str | None:
        s = settings()
        if not s["on"] or not approvals.app_open() or approvals.stop.stopped or not config.get().get("thesis", True):
            return None             # with the app closed, nothing of NEXT may spend money by itself
        if time.monotonic() < self.not_before or run.busy():
            return None
        idle = await asyncio.to_thread(idle_seconds) if s["when"] == "idle" else 0.0
        if s["when"] == "idle" and idle < 60 * s["idle_minutes"]:
            return None             # the usual case: nothing else to look up
        if not due(s, datetime.now(), last(), idle) or await asyncio.to_thread(run._held_back):
            return None
        try:
            tid = run.explore(s["interests"].strip())
        except (run.Refused, sqlite3.Error) as e:
            self.not_before = time.monotonic() + RETRY
            why = str(e) if isinstance(e, run.Refused) else f"The thesis database has a problem ({type(e).__name__})."
            if why != self.trouble:
                ask.post("Explore couldn’t start", why, word="Thesis", asked=False, seconds=30)
            self.trouble = why
            return None
        self.trouble = ""
        ask.post("Explore has started", f"NEXT is working on a private draft. It may cost up to ${run.budget():.2f}.", [("open", "Open")],
                 on_answer=lambda a: run.show(tid) if a == "open" else None, word="Thesis", key="thesis", asked=False, seconds=60)
        return tid

    async def loop(self):
        while True:
            try:
                await self.tick()
            except Exception as e:
                print(f"[explore] {type(e).__name__}: {e}", flush=True)
            await asyncio.sleep(TICK)


clock = Clock()
_loop = None


async def start():
    global _loop
    _loop = asyncio.create_task(clock.loop())


# ── Routes: this Mac only (main._LOCAL_ONLY). Before run.router, whose /{tid} would match too ──

router = APIRouter()


def view() -> dict:
    s, before = settings(), last()
    return {**{k: s[k] for k in DEFAULT}, "plan": plan(s, datetime.now(), before), "trouble": clock.trouble if s["on"] else ""}


@router.get("/api/thesis/explore")
async def get_explore():
    return run._answer(view)


@router.post("/api/thesis/explore")
async def set_explore(request: Request):
    b = await run._body(request)

    def go():
        save(b)
        clock.not_before, clock.trouble = 0.0, ""
        return view()
    return run._answer(go)
