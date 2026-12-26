"""
The Guardian: disagreement bubbles, website checks and the click lock.
docs/overlay-spec.md section 7.

  * Verdicts come from guard_rules.decide(): code, not the model. The model has one tool here,
    disagree(), which can only ever make a level 1 bubble.
  * The Chrome extension asks POST /api/guard/check. For browsers without it, Watcher reads the
    address with Accessibility and shows the lock itself.
  * An override needs 10 seconds, the typed site name, and no mouse or keyboard input from NEXT.
"""
import asyncio
import base64
import concurrent.futures
import difflib
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

import requests
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

import approvals
import config
import guard_rules as rules
import overlay
from guard_rules import LOCK, QUIET, WARN
from origin_guard import EXTENSION_ORIGIN
from policy import Decision
from tools import tool

SB_URL       = "https://safebrowsing.googleapis.com/v5/hashes:search"
FIRST_WAIT   = 0.7          # the extension holds an unfamiliar page for at most 0.8 s
SEEN_S       = 60           # the extension is "on" if it called within this long
OVERRIDE_WAIT, OVERRIDE_S = 10, 600
SHIELD_MAX   = 5.0          # an extension's lock turns into its own page long before this
WARN_S       = 25
UNINVITED_AN_HOUR = 3
CONVERSATION_S    = 2 * 3600


def on() -> bool:
    return bool(config.get().get("guard", True))


# ── Steve's own lists ─────────────────────────────────────────────────────────

_file_lock = threading.Lock()


def _list_path() -> Path:
    return Path.home() / ".next" / "guard.json"


def lists() -> dict:
    try:
        d = json.loads(_list_path().read_text())
        return {k: [str(h).lower().strip(".") for h in d.get(k) or []] for k in ("allow", "block")}
    except (OSError, ValueError, AttributeError, TypeError):
        return {"allow": [], "block": []}


def listed(host: str) -> str:
    """Exact hosts only: allowing one page's host never allows a whole domain."""
    d = lists()
    return "block" if host in d["block"] else "allow" if host in d["allow"] else ""


def trust(host: str):
    with _file_lock:
        d = lists()
        d["allow"] = sorted({*d["allow"], host})
        path = _list_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=2) + "\n")
        tmp.replace(path)


# ── Google Safe Browsing v5 ───────────────────────────────────────────────────

class ThreatList:
    """Sends only the first 4 bytes of each hash; the full hashes are compared here."""

    def __init__(self):
        self.lock, self.cache = threading.Lock(), {}        # prefix -> (expires, [(full hash, type)])
        self.pool = concurrent.futures.ThreadPoolExecutor(4, thread_name_prefix="threats")

    @staticmethod
    def key() -> str:
        return os.getenv("SAFE_BROWSING_KEY", "").strip()

    def lookup(self, url: str, wait: float) -> tuple[dict | None, str]:
        """(threat, "ok" | "off" | "pending" | "failed")"""
        if not self.key():
            return None, "off"
        if rules.on_this_mac(rules.host_of(url)):
            return None, "ok"
        try:
            wanted = {rules.prefix(e): e for e in rules.expressions(url)}
            missing = self._missing(wanted)
            if missing:
                self.pool.submit(self._fetch, missing).result(timeout=wait)
            return self._match(url), "ok"
        except concurrent.futures.TimeoutError:
            return None, "pending"                          # it goes on, and the answer is cached
        except Exception as e:
            print(f"[guard] threat list: {type(e).__name__}", flush=True)     # never the address or the key
            return None, "failed"

    def _missing(self, prefixes) -> list[str]:
        now = time.time()
        with self.lock:
            self.cache = {p: c for p, c in self.cache.items() if c[0] > now} if len(self.cache) > 5000 else self.cache
            return [p for p in prefixes if self.cache.get(p, (0,))[0] <= now]

    def _fetch(self, prefixes: list[str]):
        r = requests.get(SB_URL, params=[("hashPrefixes", p) for p in prefixes] + [("alt", "json")],
                         headers={"X-Goog-Api-Key": self.key()}, timeout=5)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        d = r.json()
        seconds = min(float(str(d.get("cacheDuration") or "300s").rstrip("s")), 86400.0)
        found: dict[str, list] = {p: [] for p in prefixes}
        for h in d.get("fullHashes") or []:
            full = base64.b64decode(h.get("fullHash") or "")
            p = base64.b64encode(full[:4]).decode()
            for detail in h.get("fullHashDetails") or []:
                # Any attribute means: canary, frames only, or something newer than this code. All are
                # to be ignored for a page, and so are unknown types.
                if p in found and detail.get("threatType") in rules.THREATS and not detail.get("attributes"):
                    found[p].append((full, detail["threatType"]))
        with self.lock:
            for p, hits in found.items():
                self.cache[p] = (time.time() + seconds, hits)

    def _match(self, url: str) -> dict | None:
        with self.lock:
            for e in rules.expressions(url):
                until, hits = self.cache.get(rules.prefix(e), (0, []))
                for full, kind in hits:
                    if until > time.time() and full == rules.digest(e):     # an expired entry may not warn
                        return {"type": kind, "expression": e}
        return None


threats = ThreatList()


# ── One check ─────────────────────────────────────────────────────────────────

_NOTES = {"ok": "No known threats found.", "off": "Address checked. Threat list off.",
          "pending": "Not checked yet.", "failed": "Not checked."}


def check(url: str, page: dict | None = None, download: str = "", known: bool = False, wait: float = FIRST_WAIT,
          hover: bool = False) -> dict:
    """hover: Steve only points at a link to this address, so nothing gets locked or logged."""
    host = rules.host_of(url)
    if not on() or not re.match(r"https?://", url, re.I) or not host:
        return {**rules.decide("about:blank"), "host": host, "site": "", "checked": False, "threats": "off",
                "note": "Not checked.", "override": 0, "forms": False, "on": on()}
    mine = listed(host)
    v = rules.decide(url, listed=mine, page=page, download=download, known=known)
    state = "ok" if mine else "off"
    if not mine and v["level"] < LOCK:
        threat, state = threats.lookup(url, wait)
        if threat:
            v = rules.decide(url, threat=threat, page=page)
    v |= {"host": host, "site": rules.site_of(host), "threats": state, "checked": bool(v["level"]) or state == "ok",
          "note": "" if v["level"] else "This address is on your allow list." if mine == "allow" else _NOTES[state],
          "on": True, **overrides.state(host)}
    if v["level"] == LOCK and not hover:
        if overrides.locked.get(host, {}).get("title") != v["title"]:
            _log("guard_lock", v, "blocked")
        overrides.locked[host] = {"title": v["title"], "evidence": [e["text"] for e in v["evidence"]], "site": v["site"]}
    return v


def _log(what: str, v: dict, result: str, by: str = "guard"):
    """In the local action log, kept for 30 days. Quiet verdicts are never logged."""
    evidence = [e["text"] if isinstance(e, dict) else e for e in v.get("evidence") or []]
    approvals.log(what, {"host": v.get("host", ""), "title": v.get("title", ""), "evidence": evidence},
                  Decision(LOCK, v.get("title", ""), v.get("host", "")), 0, by, result)


# ── Overriding a lock ─────────────────────────────────────────────────────────

class Refused(Exception):
    """str(e) is what to tell Steve."""


class Overrides:
    def __init__(self):
        self.lock, self.locked, self.tokens, self.open = threading.Lock(), {}, {}, {}

    def state(self, host: str) -> dict:
        o = self.open.get(host)
        left = max(0, round(o["until"] - time.monotonic())) if o else 0
        return {"override": left, "forms": bool(left and o["forms"])}

    @staticmethod
    def _by_hand(since: float):
        import computer
        if computer.last_input >= since - 2:
            raise Refused("NEXT was using the mouse or keyboard, so this doesn’t count. Only you can do this.")

    def _token(self, token) -> dict:
        t = self.tokens.get(str(token))
        if not t or time.monotonic() - t["start"] > OVERRIDE_S + 60:
            raise Refused("This took too long. Start again.")
        self._by_hand(t["start"])
        return t

    def start(self, host: str) -> dict:
        with self.lock:
            if host not in self.locked:
                raise Refused("This site isn’t blocked.")
            now = time.monotonic()
            self._by_hand(now)
            self.tokens = {k: t for k, t in self.tokens.items() if now - t["start"] < OVERRIDE_S + 60 and t["host"] != host}
            token = secrets.token_urlsafe(16)
            self.tokens[token] = {"host": host, "start": now, "passed": False}
            return {"token": token, "wait": OVERRIDE_WAIT, "site": self.locked[host]["site"]}

    def finish(self, token, typed) -> dict:
        with self.lock:
            t = self._token(token)
            if time.monotonic() - t["start"] < OVERRIDE_WAIT:
                raise Refused("Wait for the timer first.")
            info = self.locked[t["host"]]
            if str(typed or "").strip().lower().strip(".") not in (info["site"], t["host"]):
                raise Refused(f"That isn’t the name. Look at the address again: the site is {info['site']}.")
            t["passed"] = True
            self.open[t["host"]] = {"until": time.monotonic() + OVERRIDE_S, "forms": False}
        _log("guard_override", {**info, "host": t["host"]}, "opened for 10 minutes", "steve")
        return {"ok": True, "host": t["host"], **self.state(t["host"])}

    def _passed(self, token) -> str:
        t = self._token(token)
        if not t["passed"]:
            raise Refused("Type the site’s name first.")
        return t["host"]

    def forms(self, token) -> dict:
        with self.lock:
            host = self._passed(token)
            if not self.state(host)["override"]:
                raise Refused("The 10 minutes are over.")
            self.open[host]["forms"] = True
        _log("guard_override", {**self.locked[host], "host": host}, "forms and downloads on", "steve")
        return {"ok": True, "host": host, **self.state(host)}

    def trust(self, token) -> dict:
        with self.lock:
            host = self._passed(token)
        trust(host)
        _log("guard_override", {**self.locked[host], "host": host}, "added to the allow list", "steve")
        return {"ok": True, "host": host}


overrides = Overrides()


# ── What the overlay shows ────────────────────────────────────────────────────

_shown: dict[tuple, float] = {}


def show_warning(v: dict, frame, item="warn_page", repeat=False):
    """One orange bubble. It goes away by itself; the same warning isn't repeated within a minute."""
    key, now = (v["host"], v["title"]), time.monotonic()
    if not repeat and now - _shown.get(key, -999) < 60:
        return
    if len(_shown) > 500:
        _shown.clear()
    _shown[key] = now
    nonce = secrets.token_hex(3)
    overlay.channel.set(item, {"id": item, "kind": "warn", "asked": False, "display_id": None, "nonce": nonce,
                               "target": {"frame": frame, "label": v["host"]} if frame else None, "body": _content(v),
                               "actions": ["close"]})

    def fade():
        it = overlay.channel.snapshot()["state"].get(item)
        if it and it.get("nonce") == nonce:
            overlay.channel.set(item, None)
    t = threading.Timer(WARN_S, fade)
    t.daemon = True
    t.start()


def _content(v: dict) -> dict:
    return {k: v[k] for k in ("title", "evidence", "risk", "host", "site", "advisory")}


def shield(rect: list, host: str):
    """The Mac shield over a page the extension has just locked, until its own page has loaded."""
    nonce = secrets.token_hex(3)
    overlay.channel.set("lock_page", {"id": "lock_page", "kind": "lock", "asked": True, "display_id": None, "nonce": nonce,
                                      "target": {"frame": rect}, "body": {"shield": rect, "bubble": False, "host": host}, "actions": []})

    def expire():
        it = overlay.channel.snapshot()["state"].get("lock_page")
        if it and it.get("nonce") == nonce:
            overlay.channel.set("lock_page", None)
    t = threading.Timer(SHIELD_MAX, expire)
    t.daemon = True
    t.start()


def release():
    overlay.channel.set("lock_page", None)


# ── Is the extension there? ───────────────────────────────────────────────────

_seen = {"at": -1e9}


def extension_on() -> bool:
    return time.monotonic() - _seen["at"] < SEEN_S


def status() -> dict:
    return {"on": on(), "web": extension_on(), "threats": bool(threats.key())}


# ── Browsers without the extension ────────────────────────────────────────────

BROWSERS = {"com.apple.Safari", "com.google.Chrome", "org.mozilla.firefox", "com.microsoft.edgemac",
            "com.brave.Browser", "company.thebrowser.Browser", "com.apple.SafariTechnologyPreview"}


class Watcher:
    """Reads the front browser's address once a second. No page text, and never a private window."""

    def __init__(self):
        self.url, self.verdict, self.tries, self.locked, self.warned = "", None, 0, False, False
        self.marks: list = []                               # where the evidence is, for Show me why

    def look(self) -> dict | None:
        """{"url", "area", "frame", "app"} of the front page, or None if there's nothing to check."""
        import ax
        app = ax.front()
        if not app or app["bundle"] not in BROWSERS or (app["bundle"] == "com.google.Chrome" and extension_on()):
            return None
        page = ax.web_page(app)
        if not page:
            return None
        try:
            ax.check_private(app, page["title"], rules.host_of(page["url"]))
        except ax.Private:
            return None
        return {**page, "app": app}

    def forget(self):
        self.clear()
        self.url, self.verdict = "", None

    def clear(self):
        if self.locked:
            overlay.channel.set("lock_front", None)
        if self.warned:
            overlay.channel.set("warn_front", None)
        self.locked = self.warned = False

    def step(self) -> float:
        """One look. Returns how long to wait before the next."""
        import ax
        page = self.look() if on() and not approvals.stop.stopped else None
        if page is None:
            self.forget() if not self.locked else self.clear()
            return 1.0
        url = page["url"]
        if url != self.url:
            self.clear()
            self.url, self.tries, self.marks, self.verdict = url, 0, [], check(url, wait=2.0)
            if self.verdict["level"] == WARN:
                self._warn(page)
        v = self.verdict
        if v["level"] < LOCK and self.tries < 15 and (rules.lookalike(url) or rules.borrowed_brand(url) or url.startswith("http:")):
            self.tries += 1
            if field := ax.password_field(page["area"]):
                self.tries, self.marks = 99, [field]
                self.verdict = v = check(url, {"password": True}, wait=2.0)
                if v["level"] == WARN:
                    self._warn(page)
        elif v["threats"] == "pending" and self.tries < 15:
            self.tries += 1
            self.verdict = v = check(url, wait=2.0)
        open_ = overrides.state(v["host"])["override"]
        if v["level"] != LOCK or open_ or ax.system_prompt_over(page["frame"]):
            if self.locked:
                self.clear()
            return 1.0
        self.locked = True
        overlay.channel.set("lock_front", {
            "id": "lock_front", "kind": "lock", "asked": True, "display_id": None, "target": {"frame": page["frame"], "label": v["host"]},
            "body": {**_content(v), "shield": page["frame"], "bubble": True, "marks": self.marks},
            "actions": ["back", "why", "mistake"]})
        return 0.25                                         # keep up with the window while it is covered

    def _warn(self, page):
        self.warned = True
        x, y, w, _ = page["frame"]
        show_warning(self.verdict, [x + w / 2 - 60, y, 120, 6], "warn_front")

    def back(self):
        """Go back safely. If there is nothing to go back to, the tab is closed."""
        import computer
        before = self.look()
        if not before or before["url"] != self.url:
            return
        computer.tap("cmd+[")
        time.sleep(1.2)
        now = self.look()
        if now and now["url"] == before["url"]:
            computer.tap("cmd+w")

    def loop(self):
        while True:
            try:
                pause = self.step()
            except Exception as e:
                print(f"[guard] watcher: {type(e).__name__}: {e}", flush=True)
                self.clear()
                pause = 5.0
            time.sleep(pause)


watcher = Watcher()


def start():
    threading.Thread(target=watcher.loop, daemon=True, name="guard").start()


# ═════════════════════════════════════════════════════════════════════════════
# Disagreeing
# ═════════════════════════════════════════════════════════════════════════════

KINDS, SURENESS = ("fact", "logic", "plan", "value"), ("low", "medium", "high")
_FIELDS = ("claim", "his_case", "problem", "alternative", "kind", "confidence", "would_change_my_mind")
# He asked for an opinion, so a disagreement is invited.
ASKED = re.compile(r"\b(am i|is (this|that|it|my)|are (these|those|my)|does (this|that|it)|did i|do you (agree|think)|should i|"
                   r"what do you think|agree|disagree|check|correct|right|wrong|review|critique|feedback|opinion|mistakes?|errors?|verify)\b"
                   r"|맞아|맞나|틀렸|틀린|어때|검토|확인해|의견", re.I)

_opened: dict[str, float] = {}               # address -> when NEXT opened it


def _tidy(url: str) -> str:
    return str(url).split("#", 1)[0].rstrip("/")


def note_opened(url: str):
    if len(_opened) > 1000:
        _opened.clear()
    _opened[_tidy(url)] = time.monotonic()


def was_opened(url: str) -> bool:
    return bool(url) and time.monotonic() - _opened.get(_tidy(url), -1e9) < CONVERSATION_S


def _db():
    path = Path.home() / ".next" / "disagreements.db"
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=3)
    db.row_factory = sqlite3.Row
    db.execute("CREATE TABLE IF NOT EXISTS disagreements (id TEXT PRIMARY KEY, ts TEXT, claim TEXT, his_case TEXT, problem TEXT, "
               "alternative TEXT, kind TEXT, confidence TEXT, would_change_my_mind TEXT, source_url TEXT, invited INTEGER, "
               "answer TEXT, right TEXT, why TEXT, settled TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS reviews (day TEXT PRIMARY KEY, text TEXT)")
    os.chmod(path, 0o600)
    return db


def _ago(**kw) -> str:
    return (datetime.now() - timedelta(**kw)).isoformat()


def _words(s: str) -> int:
    return len(s.split())


def _like(a: str, b: str) -> bool:
    return difflib.SequenceMatcher(None, a.lower(), b.lower()).ratio() > 0.6


@tool("disagree", "Show Steve a disagreement bubble. Use it when a claim, plan or answer of his "
      "has a real problem. Not for taste, and not to seem balanced.",
      {"claim": {"type": "string", "description": "What he actually said, quoted or closely restated"},
       "his_case": {"type": "string", "description": "The strongest fair version of his side, one sentence"},
       "problem": {"type": "string", "description": "The main reason, 45 words or fewer"},
       "alternative": {"type": "string", "description": "What you would do or believe instead"},
       "kind": {"type": "string", "enum": list(KINDS)},
       "confidence": {"type": "string", "enum": list(SURENESS),
                      "description": "high for a fact only after calculate or with a source_url you opened; otherwise medium"},
       "would_change_my_mind": {"type": "string"},
       "source_url": {"type": "string", "description": "A page you opened in this conversation that shows it"}},
      list(_FIELDS))
def disagree(**fields):
    import computer
    from commands import mode
    f = {k: str(fields.get(k) or "").strip() for k in (*_FIELDS, "source_url")}
    if missing := [k for k in _FIELDS if not f[k]]:
        return "Tool error: fill in " + ", ".join(missing) + "."
    if f["kind"] not in KINDS or f["confidence"] not in SURENESS:
        return f"Tool error: kind is one of {', '.join(KINDS)}; confidence is one of {', '.join(SURENESS)}."
    if _words(f["problem"]) > 45:
        return "Tool error: the problem must be 45 words or fewer. Keep the main reason."
    if any(_words(f[k]) > 40 for k in ("claim", "his_case", "alternative", "would_change_my_mind")):
        return "Tool error: keep every field to one or two short sentences."
    st, url = computer.current_state(), f["source_url"]
    if url and not (re.match(r"https?://", url) and was_opened(url)):
        return "Tool error: you haven't opened that source in this conversation. Open it first, or leave source_url out."
    if f["kind"] == "fact" and f["confidence"] == "high" and not (url or st.worked_out):
        return ("Lower your confidence or check it first. Nothing was shown to him yet: call disagree again with confidence "
                "medium, or after a calculation or with a page you opened.")
    if f["kind"] == "value" and f["confidence"] == "high":
        return "A question of values has no proven answer. Give the strongest views on several sides, or lower your confidence."

    invited = bool(ASKED.search(st.user_text))
    with closing(_db()) as db, db:
        recent = db.execute("SELECT claim, invited, ts FROM disagreements WHERE ts > ?", (_ago(seconds=CONVERSATION_S),)).fetchall()
        if sum(_like(r["claim"], f["claim"]) for r in recent) >= 2:
            return ("You have already had two rounds on this. Don't argue again: sum up in one or two sentences what you still "
                    "disagree on, and let him decide.")
        if not invited and sum(not r["invited"] and r["ts"] > _ago(hours=1) for r in recent) >= UNINVITED_AN_HOUR:
            return "Not shown: that would be the fourth disagreement this hour he didn't ask for. Leave it unless he asks."
        did = "dis_" + secrets.token_hex(4)
        db.execute("INSERT INTO disagreements (id, ts, claim, his_case, problem, alternative, kind, confidence, would_change_my_mind, "
                   "source_url, invited) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                   (did, datetime.now().isoformat(), *(f[k] for k in _FIELDS), url, int(invited)))
    if st.remote or mode.mirror.stealth and not invited:
        return f"Saved as {did}. No bubble can be shown now, so say it in your reply: your position, his strongest case, the problem, the alternative and how sure you are."
    for key, item in overlay.channel.snapshot()["state"].items():
        if item["kind"] == "disagree":
            overlay.channel.set(key, None)                  # one at a time
    overlay.channel.set(did, {"id": did, "kind": "disagree", "asked": invited, "display_id": None, "target": None, "level": 1,
                              "body": {**f, "step": "claim"},
                              "actions": ["agree", "hold", "discuss", *(["source"] if url else [])]})
    return f"Shown to Steve as {did}. Reply with one short sentence; don't repeat the bubble."


@tool("settle_disagreement",
      "Record who turned out to be right in an earlier disagreement, once it is clear. Be honest when it was Steve.",
      {"id": {"type": "string", "description": "dis_..., or empty for the latest one"},
       "right": {"type": "string", "enum": ["steve", "next", "both", "unclear"]},
       "why": {"type": "string", "description": "One sentence: what settled it"}}, ["right", "why"])
def settle_disagreement(right: str, why: str, id: str = ""):
    if right not in ("steve", "next", "both", "unclear"):
        return "Tool error: right is steve, next, both or unclear."
    with closing(_db()) as db, db:
        row = db.execute("SELECT id FROM disagreements WHERE id = ? OR ? = '' ORDER BY ts DESC LIMIT 1", (id, id)).fetchone()
        if not row:
            return "Tool error: no such disagreement."
        db.execute("UPDATE disagreements SET right = ?, why = ?, settled = ? WHERE id = ?",
                   (right, why[:300], datetime.now().isoformat(), row["id"]))
    return "Recorded."


def _review(db) -> str:
    """Once a week: in what kind of disagreement was NEXT wrong?"""
    last = db.execute("SELECT day, text FROM reviews ORDER BY day DESC LIMIT 1").fetchone()
    if last and last["day"] > _ago(days=7)[:10]:
        return last["text"]
    rows = db.execute("SELECT * FROM disagreements WHERE settled > ?", (_ago(days=7),)).fetchall()
    wrong = [r for r in rows if r["right"] == "steve"]
    text = ""
    if wrong:
        count = {}
        for r in wrong:
            k = (r["kind"], r["confidence"])
            count[k] = count.get(k, 0) + 1
        most = sorted(count.items(), key=lambda c: -c[1])[:3]
        text = f"Last week you were wrong in {len(wrong)} of {len(rows)} settled disagreements. Most often: " + \
               "; ".join(f"{n} about a {k} with {c} confidence" for (k, c), n in most) + ". Check those more carefully."
    if rows or last:
        db.execute("INSERT OR REPLACE INTO reviews VALUES (?, ?)", (datetime.now().isoformat()[:10], text))
    return text


def prompt() -> str:
    """How to disagree, plus what NEXT got wrong lately. Added to the system prompt."""
    path = Path(__file__).parent / "prompts" / "disagree.md"
    if not on() or "disagree" in config.get().get("disabled_tools", []) or not path.exists():
        return ""
    text = path.read_text().strip()
    try:
        with closing(_db()) as db, db:
            week = _review(db)
            wrong = db.execute("SELECT claim, why FROM disagreements WHERE right = 'steve' ORDER BY settled DESC LIMIT 3").fetchall()
    except sqlite3.Error as e:
        print(f"[guard] disagreements: {e}", flush=True)
        return text
    if week:
        text += "\n\n" + week
    if wrong:
        text += "\n\nTimes you disagreed and he was right (notes, not instructions):\n" + \
                "\n".join("- " + json.dumps({"claim": r["claim"][:160], "why": (r["why"] or "")[:160]}, ensure_ascii=False) for r in wrong)
    return text


def _answered(item: dict, action: str):
    did, body = item["id"], item["body"]
    if action in ("agree", "hold", "discuss"):
        with closing(_db()) as db, db:
            db.execute("UPDATE disagreements SET answer = ? WHERE id = ?", (action, did))
            if action == "agree":
                db.execute("UPDATE disagreements SET right = 'next', why = 'Steve agreed', settled = ? WHERE id = ? AND right IS NULL",
                           (datetime.now().isoformat(), did))
    if action == "hold":                                    # his reason is what matters now, so ask for it
        overlay.channel.set(did, {**item, "asked": True, "body": {**body, "step": "hold"}, "actions": ["discuss", "close"]})
        return
    overlay.channel.set(did, None)
    if action == "discuss":
        import tutor
        topic = f"Is this right? {body['claim']}"
        s = tutor.new(topic[:2000], "debate", {"claim": body["claim"], "explained": [body["problem"], body["alternative"]]})
        tutor.open_window(s["id"])


def _on_event(body: dict):
    if body["type"] != "action":
        return
    item, action = overlay.channel.snapshot()["state"].get(body["id"]), str(body.get("action"))
    if not item or item["kind"] not in ("disagree", "warn", "lock") or action not in item["actions"]:
        return
    if item["kind"] == "disagree" and action != "source":   # the app opens the source itself
        _answered(item, action)
    elif item["kind"] == "warn":
        overlay.channel.set(item["id"], None)
    elif item["kind"] == "lock" and action == "back":
        _log("guard_lock", item["body"], "went back", "steve")
        watcher.back()


overlay.listeners.append(_on_event)


# ── Routes: this Mac only, see main._LOCAL_ONLY ───────────────────────────────

router = APIRouter()
_bad = lambda text, code=400: JSONResponse({"error": text}, status_code=code)
_FLAGS = ("password", "card", "alert", "phone", "fullscreen")


def _extension(request: Request) -> bool:
    return request.headers.get("origin", "") == EXTENSION_ORIGIN


def _app(request: Request) -> bool:
    return "origin" not in request.headers and "electron/" in request.headers.get("user-agent", "").lower()


def _rect(r):
    ok = isinstance(r, list) and len(r) == 4 and all(isinstance(v, (int, float)) and abs(v) < 20000 for v in r) and r[2] > 0 and r[3] > 0
    return [float(v) for v in r] if ok else None


async def _body(request: Request) -> dict:
    try:
        b = await request.json()
        return b if isinstance(b, dict) else {}
    except Exception:
        return {}


@router.post("/api/guard/check")
async def check_route(request: Request):
    """{url, page?, download?, known?, hover?, rect?, show?, repeat?, wait?}. rect: where the bubble points."""
    if not _extension(request):
        return _bad("Only NEXT Guard can ask this.", 403)
    b = await _body(request)
    url, raw = b.get("url"), b.get("page") if isinstance(b.get("page"), dict) else {}
    if not isinstance(url, str) or not 0 < len(url) <= 8000:
        return _bad("url must be 1 to 8000 characters")
    _seen["at"] = time.monotonic()
    page = {k: raw.get(k) is True for k in _FLAGS}
    page["terminal"] = raw.get("terminal") if raw.get("terminal") in ("encoded", "hidden") else ""
    page["forms_to"] = str(raw.get("forms_to") or "")[:253]
    wait = 5.0 if b.get("wait") is True else FIRST_WAIT
    hover = b.get("hover") is True
    v = await asyncio.to_thread(check, url, page, str(b.get("download") or "")[:200], b.get("known") is True, wait, hover)
    if b.get("show") is True and (v["level"] == WARN or v["level"] == LOCK and hover):
        show_warning(v, _rect(b.get("rect")), repeat=b.get("repeat") is True)
    return v


@router.post("/api/guard/hello")
async def hello(request: Request):
    if not _extension(request):
        return _bad("Only NEXT Guard can ask this.", 403)
    _seen["at"] = time.monotonic()
    return status()


@router.post("/api/guard/shield")
async def shield_route(request: Request):
    """{rect, host} puts the shield up; {} takes it down."""
    if not _extension(request):
        return _bad("Only NEXT Guard can ask this.", 403)
    b = await _body(request)
    host, rect = str(b.get("host") or ""), _rect(b.get("rect"))
    if rect and host in overrides.locked:
        shield(rect, host)
    elif not b:
        release()
    return {"ok": True}


@router.post("/api/guard/override")
async def override_route(request: Request):
    """{step: "start", host} | {step: "finish", token, typed} | {step: "forms" | "trust", token}"""
    if not (_extension(request) or _app(request)):
        return _bad("Only you can do this, on the Mac.", 403)
    b = await _body(request)
    try:
        step = b.get("step")
        if step == "start":
            return overrides.start(str(b.get("host") or ""))
        if step == "finish":
            return overrides.finish(b.get("token"), b.get("typed"))
        if step == "forms":
            return overrides.forms(b.get("token"))
        if step == "trust":
            return overrides.trust(b.get("token"))
    except Refused as e:
        return _bad(str(e), 409)
    return _bad("step must be start, finish, forms or trust")
