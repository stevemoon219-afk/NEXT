"""
Everything a thesis run knows, in SQLite. A stage reads its input here and writes its output here, so a
restart goes on at the first unfinished stage. Row IDs are "<thesis>:<short>"; callers see the short one.
"""
import json
import os
import re
import secrets
import sqlite3
import threading
from datetime import datetime
from pathlib import Path

_lock = threading.RLock()
_ready: set[str] = set()

SCHEMA = """
CREATE TABLE IF NOT EXISTS theses (
  id TEXT PRIMARY KEY, question TEXT, claim TEXT, scope TEXT,
  status TEXT,           -- running | paused | cancelled | survived | narrowed | failed | done (an analysis)
  stage TEXT, confidence TEXT,          -- NULL until the critic finishes
  version INTEGER DEFAULT 1, spent_usd REAL DEFAULT 0,
  searches INTEGER DEFAULT 0, reads INTEGER DEFAULT 0, started TEXT, updated TEXT
);
CREATE TABLE IF NOT EXISTS rivals (
  id TEXT PRIMARY KEY, thesis_id TEXT, claim TEXT, supports_if TEXT,
  weakened_if TEXT, abandoned_if TEXT, chosen INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, thesis_id TEXT, title TEXT, authors TEXT, year INTEGER,
  url TEXT, doi TEXT, kind TEXT, read_level TEXT,   -- full | part | abstract | unread
  retracted INTEGER, file TEXT, fetched TEXT, journal TEXT, note TEXT
);
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY, source_id TEXT, rival_id TEXT, finding TEXT,
  quote TEXT,                                       -- must exist in the saved file
  direction TEXT, strength TEXT, limits TEXT        -- for | against | mixed
);
CREATE TABLE IF NOT EXISTS objections (
  id TEXT PRIMARY KEY, thesis_id TEXT, round INTEGER, claim_ref TEXT, problem TEXT,
  severity TEXT, answer TEXT, outcome TEXT, raised_by TEXT   -- critic | steve
);
CREATE TABLE IF NOT EXISTS work (thesis_id TEXT, key TEXT, json TEXT, PRIMARY KEY (thesis_id, key));
"""
FIELDS = {"question", "claim", "scope", "status", "stage", "confidence", "version", "spent_usd", "searches", "reads"}
_COLS = {"rivals": ("claim", "supports_if", "weakened_if", "abandoned_if", "chosen"),
         "sources": ("title", "authors", "year", "url", "doi", "kind", "read_level", "retracted", "file", "fetched", "journal", "note"),
         "evidence": ("source_id", "rival_id", "finding", "quote", "direction", "strength", "limits"),
         "objections": ("round", "claim_ref", "problem", "severity", "answer", "outcome", "raised_by")}
_PREFIX = {"rivals": "R", "sources": "S", "evidence": "E", "objections": "O"}


def home() -> Path:
    return Path(os.path.expanduser("~/.next/theses"))


def folder(tid: str) -> Path:
    if not re.fullmatch(r"th_[0-9a-f]{10}", tid):
        raise ValueError("bad thesis ID")
    return home() / tid


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _db() -> sqlite3.Connection:
    path = home() / "theses.db"
    if str(path) not in _ready:
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with sqlite3.connect(path) as db:
            db.executescript(SCHEMA)
        _ready.add(str(path))
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    return db


def _do(sql: str, args=()):
    with _lock:
        db = _db()
        try:
            with db:
                return [dict(r) for r in db.execute(sql, args).fetchall()]
        finally:
            db.close()


# ── Theses ────────────────────────────────────────────────────────────────────

def new(stage: str, **work) -> str:
    tid = "th_" + secrets.token_hex(5)
    _do("INSERT INTO theses (id, status, stage, started, updated) VALUES (?, 'running', ?, ?, ?)", (tid, stage, now(), now()))
    for k, v in work.items():
        put(tid, k, v)
    return tid


def get(tid: str) -> dict | None:
    return next(iter(_do("SELECT * FROM theses WHERE id = ?", (tid,))), None)


def every(n: int = 50) -> list[dict]:
    return _do("SELECT * FROM theses ORDER BY started DESC, rowid DESC LIMIT ?", (n,))


def last_of(mode: str) -> str | None:
    """When the newest thesis of this mode was started."""
    return next((r["started"] for r in _do("SELECT t.started, w.json FROM theses t JOIN work w ON w.thesis_id = t.id AND w.key = 'meta' ORDER BY t.started DESC")
                 if json.loads(r["json"]).get("mode") == mode), None)


def change(tid: str, **fields):
    if not set(fields) <= FIELDS:
        raise ValueError("unknown field")
    _do(f"UPDATE theses SET {', '.join(f'{k} = ?' for k in fields)}, updated = ? WHERE id = ?", (*fields.values(), now(), tid))


def add(tid: str, *, spent_usd: float = 0, searches: int = 0, reads: int = 0):
    _do("UPDATE theses SET spent_usd = spent_usd + ?, searches = searches + ?, reads = reads + ?, updated = ? WHERE id = ?",
        (spent_usd, searches, reads, now(), tid))


def put(tid: str, key: str, value):
    _do("INSERT OR REPLACE INTO work VALUES (?, ?, ?)", (tid, key, json.dumps(value, ensure_ascii=False)))


def work(tid: str, key: str, default=None):
    row = next(iter(_do("SELECT json FROM work WHERE thesis_id = ? AND key = ?", (tid, key))), None)
    return json.loads(row["json"]) if row else default


# ── Rows that belong to a thesis ──────────────────────────────────────────────

def _short(row: dict) -> dict:
    for k in ("id", "source_id", "rival_id"):
        if row.get(k):
            row[k] = row[k].split(":", 1)[1]
    row.pop("thesis_id", None)
    return row


def _full(tid: str, k: str, v):
    return f"{tid}:{v}" if k in ("source_id", "rival_id") and v else v


def rows(table: str, tid: str) -> list[dict]:
    cols = _COLS[table]
    out = _do(f"SELECT id, {', '.join(cols)} FROM {table} WHERE id LIKE ? ORDER BY rowid", (tid + ":%",))
    return [_short(r) for r in out]


def insert(table: str, tid: str, items: list[dict], prefix: str = "") -> list[str]:
    """Add rows in one transaction and return their short IDs."""
    cols, prefix = _COLS[table], prefix or _PREFIX[table]
    with _lock:
        db = _db()
        try:
            with db:
                taken = [int(m[1]) for (i,) in db.execute(f"SELECT id FROM {table} WHERE id LIKE ?", (f"{tid}:{prefix}%",))
                         if (m := re.search(r"(\d+)$", i))]
                n, ids = max(taken, default=0), []
                for it in items:
                    n += 1
                    ids.append(f"{prefix}{n}")
                    names = ["id", *cols] + (["thesis_id"] if table != "evidence" else [])
                    vals = [f"{tid}:{prefix}{n}", *(_full(tid, c, it.get(c)) for c in cols)] + ([tid] if table != "evidence" else [])
                    db.execute(f"INSERT INTO {table} ({', '.join(names)}) VALUES ({', '.join('?' * len(names))})", vals)
                return ids
        finally:
            db.close()


def edit(table: str, tid: str, short: str, **fields):
    if not set(fields) <= set(_COLS[table]):
        raise ValueError("unknown field")
    _do(f"UPDATE {table} SET {', '.join(f'{k} = ?' for k in fields)} WHERE id = ?",
        (*(_full(tid, k, v) for k, v in fields.items()), f"{tid}:{short}"))


def drop_evidence_of(tid: str, source: str):
    _do("DELETE FROM evidence WHERE source_id = ?", (f"{tid}:{source}",))


def clear(table: str, tid: str, **where):
    """Remove rows of a stage that is about to run again."""
    if table not in _COLS or not set(where) <= set(_COLS[table]):
        raise ValueError("unknown table or field")
    _do(f"DELETE FROM {table} WHERE id LIKE ?" + "".join(f" AND {k} = ?" for k in where), (tid + ":%", *where.values()))
