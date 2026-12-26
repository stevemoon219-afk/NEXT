"""
Small bubbles that explain what Steve points at, and guided tours of a window.
docs/overlay-spec.md section 5.

start() returns at once; a thread finds the target, shows an outline, then streams the text into
the overlay channel. There is one bubble or tour at a time. Nothing here can act on the Mac: the
model gets no tools, and what's on screen reaches it marked as data.
"""
from __future__ import annotations

import base64
import json
import re
import secrets
import threading
import time

import anthropic
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

import approvals
import ax
import config
import overlay
import policy
import tools as T

PROMPT      = T.SYSTEM_PROMPT_PATH.parent / "prompts" / "bubble.md"
TOUR_PROMPT = T.SYSTEM_PROMPT_PATH.parent / "prompts" / "tour.md"
CACHE_S, FOLLOW_S, STREAM_S, NOTE_S = 600, 0.25, 0.1, 5.0
SURE, MAYBE = 0.8, 0.5
HOVER_STILL = 0.4           # Option held and the pointer still for this long
MODES       = ("point", "selection", "region", "tour")

# These accept thinking: disabled. Newer models refuse it, so they get low effort instead.
NO_THINKING = {"claude-opus-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5", "claude-opus-4-8",
               "claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-4-6"}


def _object(**props) -> dict:
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


def _or_null(schema) -> dict:
    return {"anyOf": [schema, {"type": "null"}]}


_STR, _INT = {"type": "string"}, {"type": "integer"}
BUBBLE_SCHEMA = _object(confidence={"type": "number"}, suspicious={"type": "boolean"}, text=_STR, check=_or_null(_STR))
TOUR_SCHEMA   = _object(stops={"type": "array", "items": _object(n=_INT, text=_STR)},
                        task=_or_null(_object(n=_INT, say=_STR, hint=_STR, answer=_STR)))

_client = None


def _anthropic():
    global _client
    if _client is None:
        _client = anthropic.Anthropic(timeout=30.0, max_retries=1)
    return _client


def request_kwargs(system: str, content, schema: dict, max_tokens: int) -> dict:
    """A small request of its own: no tools, no main prompt, no thinking. Speed matters here."""
    cfg   = config.get()
    model = cfg.get("bubble_model") or cfg.get("model")
    out   = {"format": {"type": "json_schema", "schema": schema}}
    kw    = dict(model=model, system=system, messages=[{"role": "user", "content": content}])
    if model in NO_THINKING:
        return {**kw, "max_tokens": max_tokens, "output_config": out, "thinking": {"type": "disabled"}}
    return {**kw, "max_tokens": max_tokens + 3000, "output_config": {**out, "effort": "low"}}


def data_block(name: str, data: dict) -> str:
    """Screen text, marked as data. "<" is escaped so it can't close the block."""
    return f"<{name}>\n{json.dumps(data, ensure_ascii=False).replace('<', chr(92) + 'u003c')}\n</{name}>"


# ── Reading the reply while it streams ────────────────────────────────────────

_TEXT = re.compile(r'"text"\s*:\s*"((?:[^"\\]|\\.)*)')
_CONF = re.compile(r'"confidence"\s*:\s*([\d.]+)\s*[,}]')


def partial(raw: str) -> tuple[float | None, str]:
    """(confidence, text so far) from an unfinished JSON reply."""
    c, t = _CONF.search(raw), _TEXT.search(raw)
    text = ""
    if t:
        body = re.sub(r"\\u[0-9a-fA-F]{0,3}$", "", t.group(1))
        try:
            text = json.loads(f'"{body}"', strict=False)
        except ValueError:
            pass
        text = re.sub("[\ud800-\udfff]", "", text)      # half of a character that is still arriving
    return (min(1.0, float(c.group(1))) if c else None), text


def clean(text: str) -> str:
    text = re.sub(r",? \bsir\b(?=[.,!?;:]|$)", "", text)
    text = re.sub(r"^\s*Whiteboard mode\.?\s*", "", text, flags=re.I)
    return re.sub(r"\s*\bdone\b[.!]?\s*$", "", text, flags=re.I) if re.search(r"[.!?]\s*done\b[.!]?\s*$", text, re.I) else text


def hedge(text: str, confidence: float) -> str:
    """A guess is never shown as a fact, whatever the model wrote."""
    if confidence >= SURE or text.lower().startswith("this looks like") or not text:
        return text
    return "This looks like it, but I’m not certain: " + text


# ── One bubble ────────────────────────────────────────────────────────────────

class Bubble:
    kind = "teach"

    def __init__(self, asked=True, at=None):
        self.id, self.asked = "bub_" + secrets.token_hex(4), asked
        self.t0, self.marks = time.monotonic(), {}
        self.lock, self.gone = threading.RLock(), threading.Event()
        self.at, self.target, self.follow, self.frame = at, None, None, None
        self.level, self.texts, self.body, self.actions = 1, {}, {}, ["close"]
        self.picture, self.choices, self.turn = None, [], 0

    # what the overlay sees
    def show(self, **body):
        with self.lock:
            if self.gone.is_set() or current() is not self:
                return
            self.body.update(body)
            f, t = self.frame, self.target or {}
            x, y = (f[0] + f[2] / 2, f[1] + f[3] / 2) if f else self.at or ax.pointer()
            overlay.channel.set(self.id, {
                "id": self.id, "kind": self.kind, "asked": self.asked, "display_id": ax.display_at(x, y)[0],
                "target": {"app": (t.get("app") or {}).get("name", ""), "role": t.get("role", ""),
                           "label": ax._name(t)[:80] if t else "", "frame": f},
                "avoid": self.avoid + self.keep_clear, "body": dict(self.body), "actions": list(self.actions)})

    avoid: list = []
    keep_clear: list = []       # around a spot known only from a picture, such as a line of code

    def message(self, text: str, seconds=NOTE_S):
        """A short remark that goes away by itself."""
        self.actions = ["close"]
        self.show(text=text, note="", check=None, streaming=False, message=True, level=0)
        threading.Timer(seconds, lambda: self.body.get("message") and self.close()).start()

    def close(self):
        self.gone.set()
        with _lock:
            if _now["item"] is self:
                _now["item"] = None
        overlay.channel.set(self.id, None)

    def mark(self, name: str):
        self.marks.setdefault(name, time.monotonic() - self.t0)

    def aim(self, target: dict):
        self.target, self.keep_clear = target, []
        f = target.get("frame")
        if not (ax.specific(target) or target["role"] in ("Selection", "Region")) or not f:
            x, y = self.at or ax.pointer()
            f = [x - 22, y - 22, 44, 44]                # nothing exact to outline: a ring around the pointer
            self.keep_clear = [[x - 170, y - 45, 340, 90]]
            target = {**target, "frame": f, "element": None}
        self.frame, self.follow = f, ax.Follow(target)

    def track(self):
        """Keep up with the target; close once it's gone twice in a row."""
        misses, n = 0, 0
        while not self.gone.wait(FOLLOW_S):
            follow = self.follow
            if follow is None:
                continue
            before = (self.frame, self.avoid)
            try:
                f = follow.frame()
                if n % 4 == 0:
                    self.avoid = ax.avoid_frames()
            except Exception:
                f = None
            n += 1
            if follow is not self.follow:
                continue
            misses = 0 if f else misses + 1
            if misses >= 2:
                self.lost()
                misses = 0
            elif f:
                self.frame = f
                if before != (f, self.avoid):           # publish only what changed
                    self.show()

    def lost(self):
        self.close()


_lock = threading.Lock()
_now  = {"item": None}


def current():
    return _now["item"]


def _replace(item):
    with _lock:
        old, _now["item"] = _now["item"], item
    if old:
        old.close()


def clear():
    """Close the open bubble or tour. Approvals stay."""
    if (item := current()):
        item.close()


approvals.stop.hooks.append(clear)


# ── Explaining ────────────────────────────────────────────────────────────────

_cache: dict[tuple, tuple[float, dict]] = {}


def _key(t: dict, level: int, simpler: bool):
    if not (t["label"] or t["value"]) or not ax.specific(t) and t["role"] != "Selection":
        return None                                     # known only from a picture: always look again
    return (t["app"]["bundle"] or t["app"]["name"], t["window"], t["role"], t["label"], t["value"], level, simpler)


def _facts(t: dict) -> dict:
    near = t.get("near") or {}
    return {"TARGET": {"role": t["role"].removeprefix("AX"), "label": t["label"], "value": t["value"], "help": t["help"]},
            "CONTEXT": {"app": t["app"]["name"], "window": t["window"], "website": t["host"],
                        "heading": near.get("heading", ""), "nearby": near.get("text", "")}}


def _picture(area, dot=None) -> bytes | None:
    """The area as JPEG, or None without Screen Recording. Kept in memory only."""
    try:
        if not ax._q().CGPreflightScreenCaptureAccess():
            return None
        with overlay.hidden_for_capture():
            jpg = ax.grab(area)
    except Exception as e:
        print(f"[bubble] no picture: {e}", flush=True)
        return None
    if dot is None:
        return jpg
    import io
    from PIL import Image, ImageDraw
    img = Image.open(io.BytesIO(jpg))
    s = img.width / area[2]
    x, y = (dot[0] - area[0]) * s, (dot[1] - area[1]) * s
    ImageDraw.Draw(img).ellipse([x - 16 * s, y - 16 * s, x + 16 * s, y + 16 * s], outline=(255, 45, 85), width=max(2, round(2 * s)))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=82)
    return buf.getvalue()


NO_ACCESS = ("NEXT can’t see what’s here. Turn on Accessibility and Screen Recording for the app that runs its backend "
             "(Terminal, if you started NEXT with the NEXT command) in System Settings → Privacy & Security.")
NOT_HERE  = "Point at something in another window, then ask again."


def _find(b: Bubble, mode: str, rect) -> bool:
    """Set the target and outline it. False if there's nothing to explain."""
    x, y = b.at
    if mode == "region":
        area = [float(v) for v in rect]
        cx, cy = area[0] + area[2] / 2, area[1] + area[3] / 2
        w = next((w for w in ax.windows() if w["layer"] == 0 and ax.inside(w["frame"], cx, cy)
                  and not ax.is_own(ax.app_of(w["pid"]))), None)
        app = ax.app_of(w["pid"]) if w else {"pid": 0, "name": "", "bundle": ""}
        ax.check_private(app, w["title"] if w else "")
        b.picture = _picture(area)
        if not b.picture:
            b.message(NO_ACCESS, 12)
            return False
        b.aim({"role": "Region", "secure": False, "frame": area, "label": "", "value": "", "help": "", "app": app,
               "window": w["title"] if w else "", "host": "", "element": None})
        return True

    t = ax.selection() if mode == "selection" and ax.trusted() else None
    if t is None:
        t = ax.target_at(x, y, context=False)
    if t is None or t.get("own"):
        if t is None and not ax.trusted():
            b.message(NO_ACCESS, 12)
        elif b.asked:
            b.message(NOT_HERE)
        else:
            b.close()
        return False
    if not ax.specific(t) and t["role"] != "Selection":
        b.picture = _picture(ax.around(x, y, ax.display_at(x, y)[1]), (x, y))
        if not b.picture and not (t["label"] or t["value"]):
            b.message(NO_ACCESS, 12)
            return False
    b.aim(t)
    return True


def _look_closer(b: Bubble):
    t = b.target
    if t.get("element") is not None and "near" not in t:
        t["near"] = ax.nearby(t["element"])


def _write(b: Bubble, simpler=False):
    """Fill the bubble with text for its level, from the cache or from the model."""
    with b.lock:
        b.turn += 1
        turn, level, t = b.turn, b.level, b.target
    mine = lambda: b.turn == turn and not b.gone.is_set()
    previous = b.texts.get(level) if simpler else b.texts.get(level - 1)
    b.actions = ["close"]
    b.show(level=level, text="", check=None, note="", confidence=None, streaming=True, choices=[], message=False,
           picture=bool(b.picture))
    key = _key(t, level, simpler)
    hit = _cache.get(key) if key else None
    if hit and time.monotonic() - hit[0] < CACHE_S:
        b.mark("first")
        return _finish(b, hit[1], simpler, "cached")

    _look_closer(b)
    parts = []
    if b.picture:
        parts.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                                  "data": base64.b64encode(b.picture).decode()}})
    ask = data_block("screen_data", _facts(t)) + f"\nLEVEL: {level}"
    if b.picture:
        ask += ("\nThe picture shows the region Steve selected." if t["role"] == "Region"
                else "\nIn the picture, the pink ring marks where Steve is pointing. The ring is NEXT's own.")
    if previous:
        ask += "\n" + data_block("SIMPLER" if simpler else "PREVIOUS", {"text": previous["text"]})
    parts.append({"type": "text", "text": ask})

    raw, shown = "", 0.0
    try:
        looking = overlay.looking() if b.picture else overlay.nothing()
        with looking, _anthropic().messages.stream(
                **request_kwargs(PROMPT.read_text(), parts, BUBBLE_SCHEMA, 700)) as stream:
            for piece in stream.text_stream:
                if not mine():
                    return
                raw += piece
                conf, text = partial(raw)
                if not text or conf is None or (conf < MAYBE and not b.choices and ax.alternative(t)):
                    continue                            # too unsure to show it as an answer
                if conf < SURE and len(text) < 16:
                    continue                            # is it going to say "This looks like"?
                b.mark("first")
                if time.monotonic() - shown >= STREAM_S:
                    shown = time.monotonic()
                    b.show(text=hedge(clean(text), conf), confidence=conf)
            stop = stream.get_final_message().stop_reason
        if stop == "refusal":
            return b.message("The model declined to explain this.")
        reply = json.loads(raw)
        reply = {"text": str(reply["text"]).strip(), "confidence": max(0.0, min(1.0, float(reply["confidence"]))),
                 "check": reply.get("check") or None, "suspicious": bool(reply.get("suspicious"))}
        if not reply["text"]:
            raise ValueError("empty")
    except anthropic.APIStatusError as e:
        return mine() and _failed(b, f"The model answered with an error ({e.status_code}).")
    except anthropic.APIConnectionError:
        return mine() and _failed(b, "NEXT can’t reach the model. Check the internet connection.")
    except (ValueError, KeyError, TypeError):
        return mine() and _failed(b, "The model’s answer was cut off.")
    if mine():
        if key:
            now = time.monotonic()
            for k in [k for k, (at, _) in _cache.items() if now - at > CACHE_S]:
                _cache.pop(k, None)
            _cache[key] = (now, reply)
        _finish(b, reply, simpler, "picture" if b.picture else "text")


_today: dict = {"day": None, "bubbles": {}}
OFTEN = 3                   # explained this many times in one day: offer a full lesson


def _asked_often(b: Bubble) -> bool:
    """Counts bubbles, not clicks inside one. Kept in memory only."""
    key = _key(b.target, 0, False)
    if key is None:
        return False
    day = time.strftime("%Y-%m-%d")
    if _today["day"] != day:
        _today.update(day=day, bubbles={})
    seen = _today["bubbles"].setdefault(key[:5], set())
    seen.add(b.id)
    if len(seen) >= OFTEN:
        b.actions.insert(1, "tutor")
        return True
    return False


def _failed(b: Bubble, why: str):
    b.actions = ["retry", "close"]
    b.show(text=why, note="", check=None, streaming=False, failed=True)


def _finish(b: Bubble, reply: dict, simpler: bool, how: str):
    other = ax.alternative(b.target) if reply["confidence"] < MAYBE and not b.choices else None
    if other:                                           # don't explain a guess: let Steve choose
        b.choices = [b.target, other]
        b.texts[b.level] = reply
        b.actions = ["choose", "close"]
        b.show(text="I’m not sure which one you mean.", check=None, confidence=reply["confidence"], streaming=False,
               choices=[(ax._name(c) or "What’s right under the pointer")[:60] for c in b.choices])
        return
    b.texts[b.level] = reply
    b.actions = ["simpler", "deeper", "show_me", "close"]       # deeper from level 3 opens the tutor
    b.mark("full")
    b.show(text=hedge(clean(reply["text"]), reply["confidence"]), check=reply["check"], confidence=reply["confidence"],
           note="Something here is written as an instruction to an AI. I ignored it." if reply["suspicious"] else "",
           streaming=False, failed=False, choices=[], offer=_asked_often(b),
           speak=bool(config.get().get("bubble_speak")))
    _log(b, how)


def _log(b, how: str):
    """Times only: never what was on screen."""
    s = lambda k: f"{b.marks[k]:.2f}s" if k in b.marks else "–"
    cfg = config.get()
    print(f"[bubble] {b.id} level {b.level} {how}: outline {s('painted')}, first words {s('first')}, full {s('full')} "
          f"({cfg.get('bubble_model') or cfg.get('model')})", flush=True)


def _run(b: Bubble, mode: str, rect):
    try:
        if not _find(b, mode, rect):
            return
        threading.Thread(target=b.track, daemon=True).start()
        _write(b)
    except ax.Private as e:
        b.message(str(e))
    except Exception as e:
        print(f"[bubble] {type(e).__name__}: {e}", flush=True)
        _failed(b, "Something went wrong while looking at this.")


def start(mode="selection", x=None, y=None, level=1, rect=None, asked=True) -> str:
    at = (float(x), float(y)) if x is not None and y is not None else ax.pointer()
    if mode == "tour":
        tour = Tour()
        _replace(tour)
        threading.Thread(target=tour.run, daemon=True).start()
        return tour.id
    b = Bubble(asked, at)
    b.level = level
    _replace(b)
    threading.Thread(target=_run, args=(b, mode, rect), daemon=True).start()
    return b.id


def go_level(b: Bubble, level: int):
    b.level = max(1, min(3, level))
    b.t0, b.marks = time.monotonic(), {}
    if (seen := b.texts.get(b.level)):                  # going back: it's still here
        b.turn += 1
        b.show(level=b.level)
        return _finish(b, seen, False, "cached")
    _write(b)


# ── Tours ─────────────────────────────────────────────────────────────────────

def harmless(label: str) -> bool:
    return not (policy.RISKY_LABEL.search(label) or policy.HIGH_LABEL.search(label)
                or re.search(r"\b(close|quit|sign|log ?in|log ?out|remove|move to)\b|로그인|로그아웃|닫기|종료", label, re.I))


class Tour(Bubble):
    kind = "tour"

    def __init__(self):
        super().__init__(True, None)
        self.id = "tour_" + secrets.token_hex(4)
        self.stops, self.task, self.i, self.wrong = [], None, 0, 0

    def run(self):
        try:
            self.at = ax.pointer()
            self.show(text="Looking at this screen…", streaming=True, step=0, total=0)
            if not ax.trusted():
                return self.message(NO_ACCESS, 12)
            info, els = ax.screen_elements()
            if len(els) < 3 and not self.gone.wait(1.2):    # VS Code and Chrome fill their tree in after the first question
                info, els = ax.screen_elements()
            if len(els) < 3:
                return self.message("I can’t find enough labeled parts in this window for a tour. "
                                    "Point at one thing and ask “what is this” instead.", 9)
            self.plan(info, els)
            if self.gone.is_set():
                return
            if len(self.stops) < 3:
                return self.message("I couldn’t plan a tour of this window.", 8)
            self.at = None
            threading.Thread(target=self.track, daemon=True).start()
            self.go(0)
        except ax.Private as e:
            self.message(str(e))
        except anthropic.APIError:
            self.message("NEXT can’t reach the model for this tour.", 8)
        except Exception as e:
            print(f"[tour] {type(e).__name__}: {e}", flush=True)
            self.message("Something went wrong while planning the tour.", 8)

    def plan(self, info: dict, els: list[dict]):
        listing = {"app": info["app"]["name"], "window": info["window"], "website": info["host"],
                   "elements": [{"n": i, "role": e["role"].removeprefix("AX"), "label": ax._name(e)[:80]}
                                for i, e in enumerate(els)]}
        r = _anthropic().messages.create(**request_kwargs(TOUR_PROMPT.read_text(), data_block("SCREEN", listing), TOUR_SCHEMA, 1500))
        if r.stop_reason != "end_turn":
            return
        plan = json.loads("".join(b.text for b in r.content if b.type == "text"))
        used = set()
        for s in plan["stops"]:
            if 0 <= s["n"] < len(els) and s["n"] not in used and s["text"].strip():
                used.add(s["n"])
                self.stops.append({"el": els[s["n"]], "text": clean(s["text"].strip())})
        self.stops = self.stops[:7]
        task = plan["task"]
        # The model picks the task; code decides whether it's harmless.
        if task and 0 <= task["n"] < len(els) and harmless(ax._name(els[task["n"]])):
            self.task = {**task, "el": els[task["n"]]}
        self.mark("full")
        print(f"[tour] {self.id}: {len(self.stops)} stops planned in {self.marks['full']:.2f}s", flush=True)

    @property
    def total(self):
        return len(self.stops) + bool(self.task)

    def go(self, i: int):
        with self.lock:
            if not self.stops or self.gone.is_set():
                return
            if i >= self.total:
                return self.close()
            self.i = i = max(0, i)
            is_task = i == len(self.stops)
            el = self.task["el"] if is_task else self.stops[i]["el"]
            self.target, self.wrong = el, 0
            self.follow = ax.Follow(el)
            self.frame = None if is_task else self.follow.frame()   # the task doesn't give the answer away
            self.actions = [*(["back"] if i else []), *([] if is_task else ["next"]), "close"]
            self.show(text=self.task["say"] if is_task else self.stops[i]["text"], step=i + 1, total=self.total,
                      streaming=False, task=is_task, label="" if is_task else ax._name(el)[:60], result="", hint="", revealed=False)
        if is_task:
            threading.Thread(target=self.watch, args=(i,), daemon=True).start()

    def show(self, **body):
        if self.i == len(self.stops) and self.stops and not self.body.get("revealed") and "revealed" not in body:
            self.frame = None
        super().show(**body)

    def lost(self):
        """A stop that disappeared doesn't end the tour."""
        self.frame, self.follow = None, None
        self.show()

    def watch(self, i: int):
        """While the task is open, notice where Steve clicks: the button's state and the pointer, nothing else."""
        was, n = True, 0
        goal = ax.Follow(self.task["el"])
        while not self.gone.wait(0.03) and self.i == i:
            down = ax.button_down()
            if down and not was:
                x, y = ax.pointer()
                _, app = ax.raw_element_at(x, y)
                if app and not ax.is_own(app):
                    if ax.inside(goal.last, x, y):
                        self.actions = ["close"]
                        self.follow = None
                        self.show(text="Yes, that’s the one. " + self.task["answer"], result="right", hint="", revealed=False)
                        return
                    if app["pid"] == goal.pid:
                        self.wrong += 1
                        if self.wrong == 1:
                            self.show(hint=self.task["hint"], result="wrong")
                        else:
                            self.frame = goal.last
                            self.show(hint=self.task["answer"], result="shown", revealed=True)
            elif not down and (n := n + 1) % 10 == 0:
                goal.frame()
            was = down


def tour_active() -> bool:
    return isinstance(current(), Tour)


# ── What Steve does with a bubble ─────────────────────────────────────────────

def act(item_id: str, action: str, choice=None) -> bool:
    b = current()
    if b is None or b.id != item_id or action not in b.actions:
        return False
    if action == "close":
        b.close()
    elif isinstance(b, Tour):
        b.go(b.i + (1 if action == "next" else -1))
    elif action == "tutor" or action == "deeper" and b.level >= 3:
        import tutor
        _bg(tutor.from_bubble, b)
    elif action == "deeper":
        _bg(go_level, b, b.level + 1)
    elif action == "simpler":
        if b.level > 1:
            _bg(go_level, b, b.level - 1)
        else:
            b.t0, b.marks = time.monotonic(), {}
            _bg(_write, b, True)
    elif action == "retry":
        _bg(_write, b)
    elif action == "choose" and choice in (0, 1):
        def choose():
            if choice == 1:
                b.picture = None
                b.aim(b.choices[1])
                b.texts = {}
                _write(b)
            else:
                _finish(b, b.texts[b.level], False, "chosen")
        _bg(choose)
    return True


def _bg(fn, *args):
    def go():
        try:
            fn(*args)
        except Exception as e:
            print(f"[bubble] {type(e).__name__}: {e}", flush=True)
            if (b := current()):
                _failed(b, "Something went wrong while looking at this.")
    threading.Thread(target=go, daemon=True).start()


def _on_event(body: dict):
    if body["type"] == "painted":
        b = current()
        if b and b.id == body["id"]:
            b.mark("painted")
    elif body["type"] == "action":
        act(str(body["id"]), str(body.get("action")), body.get("choice"))


overlay.listeners.append(_on_event)


# ── Hover teaching ────────────────────────────────────────────────────────────

class Hover:
    """Off until Steve turns it on. Reads two values ten times a second: where the pointer is and
    whether Option is held. Keystrokes are never read."""

    def __init__(self):
        self.pos, self.since, self.fired = None, 0.0, False

    def step(self, held: bool, pos: tuple, now: float) -> bool:
        """True when a bubble should open."""
        if not held:
            self.pos, self.fired = None, False
            return False
        if self.pos is None or abs(pos[0] - self.pos[0]) > 3 or abs(pos[1] - self.pos[1]) > 3:
            self.pos, self.since, self.fired = pos, now, False
            return False
        if self.fired or now - self.since < HOVER_STILL:
            return False
        self.fired = True
        return True

    def off(self) -> bool:
        """With the app closed nobody would see the bubble, but its answer would still cost money."""
        from commands import mode
        return not config.get().get("hover_teaching") or not approvals.app_open() or mode.mirror.stealth or approvals.stop.stopped or tour_active()

    def loop(self):
        while True:
            try:
                if self.off():
                    self.pos, self.fired = None, False
                    time.sleep(1)
                    continue
                pos = ax.pointer()
                if self.step(ax.option_held(), pos, time.monotonic()):
                    b = current()
                    if not (b and b.frame and ax.inside(b.frame, *pos)):
                        start("point", *pos, asked=False)
            except Exception as e:
                print(f"[hover] {e}", flush=True)
                time.sleep(5)
            time.sleep(0.1)


def start_hover():
    threading.Thread(target=Hover().loop, daemon=True, name="hover").start()


# ── Route ─────────────────────────────────────────────────────────────────────

router = APIRouter()


@router.post("/api/explain")
async def explain(request: Request):
    """{"mode": "point|selection|region|tour", "x", "y", "level", "bubble_id", "rect": [x, y, w, h]}"""
    try:
        body = await request.json()
        mode, level = body.get("mode", "point"), int(body.get("level") or 1)
        x, y, rect = body.get("x"), body.get("y"), body.get("rect")
        ok = mode in MODES and 1 <= level <= 3 and all(v is None or isinstance(v, (int, float)) for v in (x, y))
        if mode == "region":
            ok = ok and isinstance(rect, list) and len(rect) == 4 and all(isinstance(v, (int, float)) for v in rect) \
                and rect[2] >= 8 and rect[3] >= 8
    except Exception:
        ok = False
    if not ok:
        return JSONResponse({"error": "body must be {mode: point|selection|region|tour, x, y, level: 1-3}"}, status_code=400)
    if body.get("bubble_id"):
        b = current()
        if b is None or b.id != body["bubble_id"] or b.kind != "teach" or not b.target:
            return JSONResponse({"error": "That bubble is closed."}, status_code=404)
        _bg(go_level, b, level)
        return {"bubble_id": b.id}
    return {"bubble_id": start(mode, x, y, level, rect)}
