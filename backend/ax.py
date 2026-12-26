"""
What is on the screen: the element at a point, the selected text, the frame of either, and which
parts of the screen NEXT must never read. Uses macOS's Accessibility API through PyObjC.

Call these from a worker thread. Points are macOS points with a top-left origin, as in
/agents/cursors. Unknown is None or "", never a guess.

Private means: an app in config "excluded_apps", a private browser window, or a password field.
Nothing private is returned from here, and mask_private() blacks it out of pictures.
"""
from __future__ import annotations

import io
import os
import re
import subprocess
import tempfile
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlparse

import config

TIMEOUT    = 0.4            # a hung app must not hang NEXT
OWN        = {"ai.next.chat"}
CONTAINERS = {"AXApplication", "AXWindow", "AXGroup", "AXWebArea", "AXScrollArea", "AXSplitGroup", "AXLayoutArea",
              "AXSheet", "AXDrawer", "AXUnknown", "AXBrowser", "AXTabGroup", "AXList", "AXOutline", "AXTable", "AXToolbar", ""}
_LISTS     = {"AXOutline", "AXTable", "AXList", "AXToolbar", "AXBrowser", "AXTabGroup", "AXScrollArea", "AXRadioGroup",
              "AXGroup", "AXWebArea"}
# Shown by the browsers themselves in the title of a private window, in English and Korean.
PRIVATE_WINDOW = re.compile(r"\(incognito\)|inprivate|private browsing|시크릿 모드|사생활 보호|개인정보 보호 브라우징", re.I)
# macOS's own permission and password windows: never covered by a bubble, never read.
SYSTEM_PROMPTS = {"SecurityAgent", "UserNotificationCenter", "universalAccessAuthWarn", "coreautha", "tccd",
                  "CoreServicesUIAgent", "LocalAuthenticationRemoteService"}


class Private(Exception):
    """The target is something NEXT doesn't look at. str(e) is what to tell Steve."""


# ── Reading one element ───────────────────────────────────────────────────────

def _as():
    import ApplicationServices
    return ApplicationServices


def _q():
    import Quartz
    return Quartz


def trusted() -> bool:
    try:
        return bool(_as().AXIsProcessTrusted())
    except Exception:
        return False


def attr(el, name):
    err, value = _as().AXUIElementCopyAttributeValue(el, name, None)
    return value if err == 0 else None


def text_attr(el, name, limit=400) -> str:
    v = attr(el, name)
    if isinstance(v, bool) or v is None:
        return ""
    # Icon fonts use private characters, which mean nothing as text.
    return re.sub("[\ue000-\uf8ff]", "", str(v)).strip()[:limit] if isinstance(v, (str, int, float)) else ""


def _unpack(value, kind):
    ok, out = _as().AXValueGetValue(value, kind, None)
    return out if ok else None


def frame_of(el) -> list[float] | None:
    AS = _as()
    pos, size = attr(el, "AXPosition"), attr(el, "AXSize")
    if pos is None or size is None:
        return None
    p, s = _unpack(pos, AS.kAXValueCGPointType), _unpack(size, AS.kAXValueCGSizeType)
    return [float(p.x), float(p.y), float(s.width), float(s.height)] if p and s else None


def pid_of(el) -> int | None:
    err, pid = _as().AXUIElementGetPid(el, None)
    return int(pid) if err == 0 else None


def app_of(pid) -> dict:
    try:
        import AppKit
        a = AppKit.NSRunningApplication.runningApplicationWithProcessIdentifier_(pid)
        return {"pid": pid, "name": str(a.localizedName() or ""), "bundle": str(a.bundleIdentifier() or "")}
    except Exception:
        return {"pid": pid, "name": "", "bundle": ""}


def is_own(app: dict) -> bool:
    return app["bundle"] in OWN


def label_of(el) -> str:
    return text_attr(el, "AXTitle", 160) or text_attr(el, "AXDescription", 160)


def describe(el) -> dict:
    """The facts about one element. The value of a password field is never read."""
    secure = attr(el, "AXSubrole") == "AXSecureTextField"
    return {"role": str(attr(el, "AXRole") or ""), "secure": secure, "frame": frame_of(el),
            "label": label_of(el), "value": None if secure else text_attr(el, "AXValue"),
            "help": text_attr(el, "AXHelp", 200)}


# ── Finding it ────────────────────────────────────────────────────────────────

def _hit(root, x, y):
    err, el = _as().AXUIElementCopyElementAtPosition(root, x, y, None)
    return el if err == 0 else None


def _root(pid=None):
    AS = _as()
    root = AS.AXUIElementCreateApplication(pid) if pid else AS.AXUIElementCreateSystemWide()
    AS.AXUIElementSetMessagingTimeout(root, TIMEOUT)
    return root


def inside(frame, x, y) -> bool:
    return bool(frame) and frame[0] <= x < frame[0] + frame[2] and frame[1] <= y < frame[1] + frame[3]


def windows() -> list[dict]:
    """On-screen windows, front to back."""
    Q = _q()
    out = []
    for w in Q.CGWindowListCopyWindowInfo(Q.kCGWindowListOptionOnScreenOnly, Q.kCGNullWindowID) or []:
        b = w.get("kCGWindowBounds")
        if b and w.get("kCGWindowAlpha", 1) > 0:
            out.append({"id": int(w["kCGWindowNumber"]), "pid": int(w["kCGWindowOwnerPID"]),
                        "owner": str(w.get("kCGWindowOwnerName") or ""), "title": str(w.get("kCGWindowName") or ""),
                        "layer": int(w.get("kCGWindowLayer", 0)),
                        "frame": [float(b["X"]), float(b["Y"]), float(b["Width"]), float(b["Height"])]})
    return out


# Never set AXManualAccessibility to get more detail out of Chrome or Electron apps: VS Code then
# believes a screen reader is running and asks Steve about it.

def _drill(el, x, y, depth=5):
    """Lists, tab strips and web pages often answer with the whole container: find the item really
    under the point. If nothing inside has a name, the container stays."""
    best = el
    while depth and str(attr(el, "AXRole") or "") in _LISTS:
        kids = attr(el, "AXVisibleRows") or attr(el, "AXVisibleChildren") or attr(el, "AXChildren") or []
        hits = [(f[2] * f[3], i, k) for i, k in enumerate(list(kids)[:200]) if inside(f := frame_of(k), x, y)]
        if not hits:
            break
        el, depth = min(hits)[2], depth - 1
        if str(attr(el, "AXRole") or "") not in CONTAINERS or label_of(el):
            best = el
    return best


def _settle(el, x, y):
    """The named thing at the point. Chrome puts an empty group over its tabs: look beside it."""
    found = _drill(el, x, y)
    node = el
    for _ in range(2):
        if str(attr(found, "AXRole") or "") not in CONTAINERS or label_of(found) or attr(node, "AXChildren"):
            break
        if (node := attr(node, "AXParent")) is None:
            break
        other = _drill(node, x, y)
        if str(attr(other, "AXRole") or "") not in CONTAINERS:
            return other
    return found


def raw_element_at(x: float, y: float):
    """(element, app) at a point. NEXT's own click-through windows are looked through."""
    el = _hit(_root(), x, y)
    app = app_of(pid_of(el)) if el is not None else None
    if app and not is_own(app):
        return el, app
    if app and str(attr(el, "AXRole") or "") not in CONTAINERS:
        return el, app                                  # really NEXT: a bubble, the island, the HUD
    for w in windows():
        if w["layer"] < 0 or w["layer"] > 25 or not inside(w["frame"], x, y):
            continue
        under = app_of(w["pid"])
        if is_own(under):
            continue
        el = _hit(_root(w["pid"]), x, y)
        if el is not None:
            return el, under
    return None, app


def element_at(x: float, y: float) -> dict | None:
    """The element at a point, or None. See target_at() for the version that respects privacy."""
    el, app = raw_element_at(x, y)
    return {**describe(el), "app": app} if el is not None and not is_own(app) else None


# ── What NEXT doesn't look at ─────────────────────────────────────────────────

def excluded(app: dict, host: str = "") -> bool:
    """An entry is an app name, a bundle ID, or a website such as "kbstar.com"."""
    name, bundle, host = app["name"].lower(), app["bundle"].lower(), host.lower()
    for entry in config.get().get("excluded_apps") or []:
        e = str(entry).strip().lower()
        if e and (e in (name, bundle) or host == e or host.endswith("." + e)):
            return True
    return False


def _up(el, limit=40):
    while el is not None and limit:
        yield el
        el, limit = attr(el, "AXParent"), limit - 1


def _surroundings(el) -> tuple[str, str]:
    """(window title, website host) of an element."""
    title = host = ""
    win = attr(el, "AXWindow")
    if win is not None:
        title = text_attr(win, "AXTitle", 200)
    for node in _up(el):
        if attr(node, "AXRole") == "AXWebArea":
            url = attr(node, "AXURL")
            host = urlparse(str(url)).hostname or "" if url is not None else ""
    return title, host


def check_private(app: dict, title: str = "", host: str = "", secure: bool = False):
    if secure:
        raise Private("I don’t look at password fields.")
    if excluded(app, host):
        raise Private("I don’t look at this app." if not host else "I don’t look at this website.")
    if PRIVATE_WINDOW.search(title):
        raise Private("I don’t look at private windows.")


def private_windows(wins=None) -> list[dict]:
    return [w for w in (windows() if wins is None else wins)
            if w["owner"] in SYSTEM_PROMPTS or PRIVATE_WINDOW.search(w["title"]) or excluded(app_of(w["pid"]))]


def mask_private(img, area, wins=None):
    """Black out what's private in a picture of `area` [x, y, w, h], where it is visible."""
    from PIL import Image, ImageDraw
    wins = windows() if wins is None else wins
    bad = {w["id"] for w in private_windows(wins)}
    if not bad:
        return img
    sx, sy = img.width / area[2], img.height / area[3]
    mask = Image.new("1", img.size, 0)
    draw = ImageDraw.Draw(mask)
    for w in reversed(wins):                            # back to front: what's in front uncovers itself
        x, y, ww, hh = w["frame"]
        hide = w["id"] in bad
        if hide or w["layer"] == 0:
            draw.rectangle([(x - area[0]) * sx, (y - area[1]) * sy,
                            (x + ww - area[0]) * sx, (y + hh - area[1]) * sy], fill=1 if hide else 0)
    img.paste((0, 0, 0), mask=mask)
    return img


# ── A target worth explaining ─────────────────────────────────────────────────

def _texts(el, out: list, limit: int, end: float, depth=0):
    """Readable text under an element, in order. Skips password fields."""
    if sum(map(len, out)) >= limit or time.monotonic() > end or depth > 12:
        return
    role = attr(el, "AXRole")
    if attr(el, "AXSubrole") == "AXSecureTextField":
        return
    if role in ("AXStaticText", "AXTextArea", "AXTextField"):
        t = text_attr(el, "AXValue", limit)
        if t and t not in out[-3:]:
            out.append(t)
        return
    if role in ("AXButton", "AXLink", "AXImage", "AXCheckBox", "AXMenuItem", "AXPopUpButton") and label_of(el):
        out.append(label_of(el))
        return
    for kid in list(attr(el, "AXChildren") or [])[:60]:
        _texts(kid, out, limit, end, depth + 1)


def _heading(el, end) -> str:
    """The closest heading before an element on a web page."""
    node = el
    for _ in range(8):
        parent = attr(node, "AXParent")
        if parent is None or time.monotonic() > end:
            return ""
        kids = list(attr(parent, "AXChildren") or [])[:80]
        before = kids[:kids.index(node)] if node in kids else []
        for k in reversed(before):
            if attr(k, "AXRole") == "AXHeading":
                got: list = []
                _texts(k, got, 120, end)
                return (" ".join(got) or label_of(k))[:120]
        node = parent
    return ""


def nearby(el, limit=600, budget=0.35) -> dict:
    end, best = time.monotonic() + budget, []
    for i, node in enumerate(_up(el, 6)):
        if i == 0 and attr(node, "AXRole") not in CONTAINERS:
            continue
        if attr(node, "AXRole") in ("AXWindow", "AXApplication") and best:
            break
        got: list = []
        _texts(node, got, limit, end)
        best = got or best
        if sum(map(len, best)) >= limit or time.monotonic() > end or attr(node, "AXRole") == "AXWebArea":
            break                                       # beyond the page there is only the browser's toolbar
    return {"heading": _heading(el, end + 0.1), "text": " · ".join(best)[:limit]}


def specific(t: dict) -> bool:
    """False if the element is too big or too vague to say what Steve is pointing at."""
    f = t["frame"]
    if not f or not (t["label"] or t["value"]):
        return False
    return not (t["role"] in CONTAINERS and f[2] * f[3] > 60000)


def _name(d: dict) -> str:
    return d["label"] or (d["value"] or "")[:80] or d["help"]


def target_from(el, app: dict, context=True) -> dict:
    """Everything a bubble needs to know about an element. Raises Private."""
    title, host = _surroundings(el)
    d = describe(el)
    check_private(app, title, host, d["secure"])
    node = el
    if d["role"] in ("AXRow", "AXCell") and not d["label"]:
        got: list = []
        _texts(el, got, 160, time.monotonic() + 0.1)
        d["label"] = " · ".join(got)[:160]
    if not d["label"] and not d["value"]:               # an icon inside a button: read the button
        for parent in list(_up(el, 4))[1:]:
            up = describe(parent)
            if up["role"] in ("AXWindow", "AXApplication", "AXWebArea"):
                break
            check_private(app, title, host, up["secure"])
            if up["label"] or up["value"]:
                node, d = parent, up
                break
    if d["role"] in ("AXWindow", "AXApplication", "AXWebArea") and d["frame"]:
        d = {**d, "label": "", "value": ""}             # a whole window says nothing about a point
    out = {**d, "app": app, "window": title, "host": host, "element": node}
    if context:
        out["near"] = nearby(node)
    return out


def target_at(x: float, y: float, context=True) -> dict | None:
    """What Steve is pointing at. {"own": True} for NEXT itself. Raises Private."""
    el, app = raw_element_at(x, y)
    if el is None:
        # Accessibility knows nothing here; still refuse to look at a private window.
        w = next((w for w in windows() if w["layer"] == 0 and inside(w["frame"], x, y)), None)
        if w:
            app = app_of(w["pid"])
            check_private(app, w["title"])
            return {"role": "", "secure": False, "frame": None, "label": "", "value": "", "help": "", "app": app,
                    "window": w["title"], "host": "", "element": None, "near": {"heading": "", "text": ""}}
        return None
    if is_own(app):
        return {"own": True}
    return target_from(_settle(el, x, y), app, context)


def alternative(t: dict) -> dict | None:
    """The other thing Steve may have meant: the nearest named element around the target."""
    if t.get("element") is None:
        return None
    for parent in list(_up(t["element"], 6))[1:]:
        d = describe(parent)
        if d["role"] in ("AXWindow", "AXApplication", "AXWebArea"):
            return None
        if _name(d) and _name(d) != _name(t) and not d["secure"]:
            return {**t, **d, "element": parent}
    return None


def _bounds_for_range(el, rng) -> list[float] | None:
    AS = _as()
    err, v = AS.AXUIElementCopyParameterizedAttributeValue(el, "AXBoundsForRange", rng, None)
    r = _unpack(v, AS.kAXValueCGRectType) if err == 0 and v is not None else None
    if not r or r.size.height <= 0 or (r.origin.x == 0 and r.origin.y == 0):
        return None
    return [float(r.origin.x), float(r.origin.y), max(2.0, float(r.size.width)), float(r.size.height)]


def _focused():
    app = attr(_root(), "AXFocusedApplication")
    if app is None:
        w = next((w for w in windows() if w["layer"] == 0 and not is_own(app_of(w["pid"]))), None)
        app = _root(w["pid"]) if w else None
    return attr(app, "AXFocusedUIElement") if app is not None else None


def selection() -> dict | None:
    """The selected text as a target, or None. Raises Private."""
    el = _focused()
    if el is None:
        return None
    app = app_of(pid_of(el))
    if is_own(app):
        return None
    text = ""
    for node in _up(el, 12):                            # in a browser the page holds the selection
        if attr(node, "AXSubrole") == "AXSecureTextField":
            raise Private("I don’t look at password fields.")
        text = text_attr(node, "AXSelectedText", 4000)
        if text:
            el = node
            break
        if attr(node, "AXRole") in ("AXWebArea", "AXWindow"):
            break
    if not text:
        return None
    title, host = _surroundings(el)
    check_private(app, title, host)
    rng = attr(el, "AXSelectedTextRange")
    frame = _bounds_for_range(el, rng) if rng is not None else None
    if frame is None:
        marks = attr(el, "AXSelectedTextMarkerRange")   # Chrome and Safari
        if marks is not None:
            err, v = _as().AXUIElementCopyParameterizedAttributeValue(el, "AXBoundsForTextMarkerRange", marks, None)
            r = _unpack(v, _as().kAXValueCGRectType) if err == 0 and v is not None else None
            if r and r.size.height > 0:
                frame = [float(r.origin.x), float(r.origin.y), float(r.size.width), float(r.size.height)]
    return {"role": "Selection", "secure": False, "frame": frame, "label": "", "value": text, "help": "",
            "app": app, "window": title, "host": host, "element": None,
            "near": {"heading": "", "text": text_attr(el, "AXValue", 100000)[:1200] if attr(el, "AXRole") == "AXTextArea" else ""}}


def screen_elements(limit=60, budget=1.6) -> tuple[dict, list[dict]]:
    """(app facts, named elements) of the front window, for a tour. Raises Private."""
    front = next((w for w in windows() if w["layer"] == 0 and not is_own(app_of(w["pid"]))
                  and w["frame"][2] > 200 and w["frame"][3] > 150), None)
    if front is None:
        return {}, []
    app = app_of(front["pid"])
    check_private(app, front["title"])
    root = _root(front["pid"])
    win = attr(root, "AXFocusedWindow") or attr(root, "AXMainWindow")
    if win is None:
        return {}, []
    title, bounds = text_attr(win, "AXTitle", 200), frame_of(win) or front["frame"]
    check_private(app, title)
    out, seen, end = [], set(), time.monotonic() + budget
    hosts = set()

    def walk(el, depth):
        if len(out) >= limit or depth > 24 or time.monotonic() > end:
            return
        d = describe(el)
        if d["secure"]:
            return
        if d["role"] == "AXWebArea":
            url = attr(el, "AXURL")
            host = urlparse(str(url)).hostname or "" if url is not None else ""
            check_private(app, title, host)
            hosts.add(host)
        f, name = d["frame"], _name(d)
        if f and name and d["role"] not in ("AXWindow", "AXWebArea") and f[2] >= 8 and f[3] >= 8 \
                and inside(bounds, f[0] + f[2] / 2, f[1] + f[3] / 2) and (d["role"], name) not in seen:
            seen.add((d["role"], name))
            out.append({**d, "app": app, "window": title, "host": "", "element": el})
        for kid in list(attr(el, "AXChildren") or [])[:80]:
            walk(kid, depth + 1)

    walk(win, 0)
    return {"app": app, "window": title, "host": next(iter(hosts), ""), "frame": bounds}, out


# ── Controls by name ──────────────────────────────────────────────────────────

def front_text(limit=6000, seconds=0.5) -> str:
    """Words in the front window. "" if it is private. Used only to look for orders aimed at NEXT."""
    try:
        app = front()
        if not app or excluded(app):
            return ""
        root = _root(app["pid"])
        win = attr(root, "AXFocusedWindow") or attr(root, "AXMainWindow")
        if win is None or PRIVATE_WINDOW.search(text_attr(win, "AXTitle", 200)):
            return ""
        page = web_page(app) if attr(win, "AXDocument") else None
        if page and excluded(app, urlparse(page["url"]).hostname or ""):
            return ""
        got: list = []
        _texts((page or {}).get("area") or win, got, limit, time.monotonic() + seconds)
        return "\n".join(got)
    except Exception:
        return ""


def control(app: str, name: str, role: str = ""):
    """A control by its exact name, in the app's front window, then in its menus. None if there isn't one."""
    want = name.strip().lower()
    try:
        if app:
            pid = next((w["pid"] for w in windows() if app.lower() in ((a := app_of(w["pid"]))["name"].lower(), w["owner"].lower(), a["bundle"].lower())), None)
        else:
            pid = (front() or {}).get("pid")
        if not pid or not want or is_own(app_of(pid)):
            return None
        root = _root(pid)

        def match(el):
            r = str(attr(el, "AXRole") or "")
            return (not role or r == role) and r not in ("AXWindow", "AXApplication", "AXStaticText") and label_of(el).lower() == want
        win = attr(root, "AXFocusedWindow") or attr(root, "AXMainWindow")
        found = _search(win, match, 3000, 1.5) if win is not None and role != "AXMenuItem" else None
        bar = attr(root, "AXMenuBar") if found is None else None
        return found if bar is None else _search(bar, match, 3000, 1.5)
    except Exception:
        return None


def press(el) -> bool:
    """Press it, or put the cursor in it if it is a text field."""
    AS = _as()
    if str(attr(el, "AXRole") or "") in ("AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"):
        return AS.AXUIElementSetAttributeValue(el, "AXFocused", True) == 0
    return AS.AXUIElementPerformAction(el, "AXPress") == 0


# ── Where things are ──────────────────────────────────────────────────────────

def pointer() -> tuple[float, float]:
    Q = _q()
    p = Q.CGEventGetLocation(Q.CGEventCreate(None))
    return float(p.x), float(p.y)


def option_held() -> bool:
    """Only Option, with no other modifier. Reads the current state; no keystrokes are recorded."""
    Q = _q()
    flags = Q.CGEventSourceFlagsState(Q.kCGEventSourceStateCombinedSessionState)
    others = Q.kCGEventFlagMaskCommand | Q.kCGEventFlagMaskControl | Q.kCGEventFlagMaskShift
    return bool(flags & Q.kCGEventFlagMaskAlternate) and not flags & others


def button_down() -> bool:
    Q = _q()
    return bool(Q.CGEventSourceButtonState(Q.kCGEventSourceStateCombinedSessionState, Q.kCGMouseButtonLeft))


def display_at(x: float, y: float) -> tuple[int, list[float]]:
    """(display ID, bounds). Electron uses the same IDs."""
    Q = _q()
    err, ids, n = Q.CGGetDisplaysWithPoint((x, y), 1, None, None)
    did = int(ids[0]) if err == 0 and n else int(Q.CGMainDisplayID())
    b = Q.CGDisplayBounds(did)
    return did, [float(b.origin.x), float(b.origin.y), float(b.size.width), float(b.size.height)]


def display_area(number: int = 1) -> list[float]:
    """Bounds of a display as screencapture -D counts them: 1 is the main one."""
    Q = _q()
    err, ids, n = Q.CGGetActiveDisplayList(16, None, None)
    main = Q.CGMainDisplayID()
    order = [main, *(i for i in (ids or ())[:n] if i != main)]
    b = Q.CGDisplayBounds(order[number - 1] if number <= len(order) else main)
    return [float(b.origin.x), float(b.origin.y), float(b.size.width), float(b.size.height)]


def avoid_frames() -> list[list[float]]:
    """What a bubble must not cover: the text cursor, a selection, macOS permission windows."""
    out = [w["frame"] for w in windows() if w["owner"] in SYSTEM_PROMPTS and w["layer"] >= 0 and w["frame"][3] > 60]
    try:
        el = _focused()
        rng = attr(el, "AXSelectedTextRange") if el is not None else None
        caret = _bounds_for_range(el, rng) if rng is not None else None
        if caret:
            out.append(caret)
    except Exception:
        pass
    return out


# ── The page in a browser ─────────────────────────────────────────────────────

def front() -> dict | None:
    """The app in front, never NEXT itself."""
    app = attr(_root(), "AXFocusedApplication")
    found = app_of(pid_of(app)) if app is not None else None
    if found and not is_own(found):
        return found
    return next((a for w in windows() if w["layer"] == 0 and not is_own(a := app_of(w["pid"]))), None)


def _search(root, want, nodes: int, seconds: float):
    """The first element for which want(el) is true, nearest first. None if it takes too long."""
    queue, until = deque([root]), time.monotonic() + seconds
    while queue and nodes and time.monotonic() < until:
        el, nodes = queue.popleft(), nodes - 1
        if want(el):
            return el
        queue.extend(attr(el, "AXChildren") or [])
    return None


def web_page(app: dict) -> dict | None:
    """{"url", "title", "frame", "area"} of the page in the app's front window. No page text."""
    root = _root(app["pid"])
    win = attr(root, "AXFocusedWindow") or attr(root, "AXMainWindow")
    whole = frame_of(win) if win is not None else None
    if not whole:
        return None
    area = _search(win, lambda el: str(attr(el, "AXRole") or "") == "AXWebArea", 400, 0.4)
    if area is None:
        # Chrome leaves its pages out until something inside one is asked for by position.
        el = _hit(root, whole[0] + whole[2] / 2, whole[1] + whole[3] * 0.6)
        area = next((n for n in _up(el) if str(attr(n, "AXRole") or "") == "AXWebArea"), None)
    url = attr(area, "AXURL") if area is not None else attr(win, "AXDocument")
    f = frame_of(area) if area is not None else None
    if f is None:                                       # only the address is known: everything below the toolbar
        bar = _search(win, lambda el: str(attr(el, "AXRole") or "") == "AXTextField", 400, 0.2)
        b = frame_of(bar) if bar is not None else None
        top = b[1] + b[3] + 8 if b else whole[1] + 90
        f = [whole[0], top, whole[2], whole[1] + whole[3] - top]
    if not url:
        return None
    # Only the part inside the window: a page can be longer than what shows.
    x, y = max(f[0], whole[0]), max(f[1], whole[1])
    r, b = min(f[0] + f[2], whole[0] + whole[2]), min(f[1] + f[3], whole[1] + whole[3])
    if r - x < 50 or b - y < 50:
        return None
    return {"url": str(url), "title": text_attr(win, "AXTitle", 200), "frame": [x, y, r - x, b - y], "area": area}


def password_field(area) -> list[float] | None:
    """Where the page's password field is, or None. What is typed in it is never read."""
    if area is None:
        return None
    el = _search(area, lambda el: attr(el, "AXSubrole") == "AXSecureTextField", 1500, 0.4)
    return frame_of(el) if el is not None else None


def system_prompt_over(frame) -> bool:
    """A macOS password or permission window touches this area."""
    return any(w["owner"] in SYSTEM_PROMPTS and w["layer"] >= 0 and w["frame"][3] > 60
               and w["frame"][0] < frame[0] + frame[2] and w["frame"][0] + w["frame"][2] > frame[0]
               and w["frame"][1] < frame[1] + frame[3] and w["frame"][1] + w["frame"][3] > frame[1] for w in windows())


class Follow:
    """Follows a target as its window moves or scrolls. frame() is None once it can't be seen."""

    def __init__(self, target: dict):
        self.el, self.pid, self.last = target.get("element"), target["app"]["pid"], target["frame"]
        self.anchor = None
        if self.el is None and self.last:               # no element: keep its place in the window under it
            x, y = self.last[0] + self.last[2] / 2, self.last[1] + self.last[3] / 2
            w = next((w for w in windows() if w["pid"] == self.pid and w["layer"] == 0 and inside(w["frame"], x, y)), None)
            if w:
                self.anchor = (w["id"], self.last[0] - w["frame"][0], self.last[1] - w["frame"][1])

    def frame(self) -> list[float] | None:
        wins = windows()
        if self.el is not None:
            f = frame_of(self.el)
        elif self.anchor:
            w = next((w for w in wins if w["id"] == self.anchor[0]), None)
            f = [w["frame"][0] + self.anchor[1], w["frame"][1] + self.anchor[2], *self.last[2:]] if w else None
        else:
            return self.last
        if not f:
            return None
        # Scrolled out of its window, or another app's window is now in front of it.
        x, y = f[0] + f[2] / 2, f[1] + f[3] / 2
        top = next((w for w in wins if 0 <= w["layer"] <= 25 and inside(w["frame"], x, y)
                    and not is_own(app_of(w["pid"])) and w["frame"][3] > 40), None)
        if top is not None and top["pid"] != self.pid and top["layer"] == 0:
            return None
        if top is None and any(w["pid"] == self.pid and w["layer"] == 0 for w in wins):
            return None
        self.last = f
        return f


# ── Pictures ──────────────────────────────────────────────────────────────────

def grab(area: list[float], max_w=1000) -> bytes:
    """JPEG of part of the screen. The file macOS writes is deleted at once; private parts are black."""
    from PIL import Image
    wins = windows()
    fd, path = tempfile.mkstemp(prefix="next-crop-", suffix=".png")     # readable by Steve's account only
    os.close(fd)
    try:
        r = subprocess.run(["screencapture", "-x", "-t", "png", "-R", ",".join(str(int(round(v))) for v in area), path],
                           capture_output=True, timeout=5)
        if r.returncode != 0 or not Path(path).stat().st_size:
            raise RuntimeError("macOS didn't return a picture")
        img = Image.open(path).convert("RGB")
    finally:
        Path(path).unlink(missing_ok=True)
    img = mask_private(img, area, wins)
    if img.width > max_w:
        img = img.resize((max_w, round(img.height * max_w / img.width)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=80)
    return buf.getvalue()


def around(x: float, y: float, bounds: list[float], w=500.0, h=350.0) -> list[float]:
    """A w by h area around a point, kept on its display."""
    w, h = min(w, bounds[2]), min(h, bounds[3])
    return [min(max(x - w / 2, bounds[0]), bounds[0] + bounds[2] - w),
            min(max(y - h / 2, bounds[1]), bounds[1] + bounds[3] - h), w, h]
