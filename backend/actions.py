"""
Actions with a way back: moving files, arranging windows, opening apps, and undo.

A tool that can be reversed leaves the way back in RunState.undo; tools.execute() stores it with
the action in ~/.next/actions.db. "NEXT, undo that" reverses the newest one.
"""
import ctypes
import errno
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import JSONResponse, Response

import approvals
import ax
import computer
from tools import run_child, tool

OPENS = {".pdf", ".md", ".txt", ".rtf", ".csv", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".pages", ".numbers",
         ".key", ".png", ".jpg", ".jpeg", ".heic", ".gif", ".webp", ".mp3", ".m4a", ".mp4", ".mov"}     # nothing that can run


class CantUndo(Exception):
    pass


# ── Files ─────────────────────────────────────────────────────────────────────

def _rename(src: Path, dst: Path):
    """Move in one step, and fail if the name is taken. os.rename would replace the other file."""
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renamex_np(os.fsencode(src), os.fsencode(dst), 0x4) != 0:       # RENAME_EXCL
        e = ctypes.get_errno()
        raise OSError(e, os.strerror(e), str(dst))


def place_file(src: Path, dst: Path) -> list[str]:
    """Move src to exactly dst. Returns the folders it had to make. Raises FileExistsError if dst exists."""
    made = []
    for p in [dst.parent, *dst.parent.parents]:
        if p.exists():
            break
        made.append(str(p))
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        try:
            _rename(src, dst)
        except OSError as e:
            if e.errno != errno.EXDEV:
                raise
            tmp = dst.with_name(f".{dst.name}.next-part")                   # another disk: copy, then swap in
            (shutil.copytree if src.is_dir() and not src.is_symlink() else shutil.copy2)(src, tmp, **({"symlinks": True} if src.is_dir() else {}))
            try:
                _rename(tmp, dst)
            except OSError:
                shutil.rmtree(tmp) if tmp.is_dir() else tmp.unlink()
                raise
            shutil.rmtree(src) if src.is_dir() and not src.is_symlink() else src.unlink()
    except OSError:
        _drop(made)
        raise
    return made


def _drop(folders: list[str]):
    """Take away folders NEXT made itself, only while they are empty."""
    for p in folders:
        try:
            os.rmdir(p)
        except OSError:
            break


def _short(p: Path) -> str:
    home = Path.home().resolve()
    return f"~/{p.relative_to(home)}" if p != home and p.is_relative_to(home) else str(p)


def _full(path: str) -> Path:
    p = Path(path).expanduser()
    if not p.is_absolute():
        raise ValueError(f"Give the whole path, starting with / or ~: {path}")
    return p.parent.resolve() / p.name


@tool("move_file",
      "Move or rename one file or folder. Never overwrites. Always use this, not mv: Steve can undo it. "
      "dst is the new full path, or an existing folder (or a path ending in /) to keep the name.",
      {"src": {"type": "string", "description": "Full path of the file"}, "dst": {"type": "string"}}, ["src", "dst"])
def move_file(src: str, dst: str):
    try:
        s = _full(src)
        d = _full(dst.rstrip("/") or "/")
        if dst.endswith("/") or d.is_dir():
            d = d / s.name
        if not os.path.lexists(s):
            return f"Tool error: there is no file at {s}. Nothing was moved."
        size = s.lstat().st_size
        made = place_file(s, d)
    except ValueError as e:
        return f"Tool error: {e}"
    except FileExistsError:
        return f"Tool error: {d.name} already exists in {d.parent}. Nothing was moved."
    except OSError as e:
        return f"Tool error: {e.strerror or e}. Nothing was moved."
    if os.path.lexists(s) or not os.path.lexists(d) or d.lstat().st_size != size:
        return f"Tool error: the move of {s.name} can't be confirmed. Look in {d.parent}."
    st = computer.current_state()
    st.undo = {"do": "move", "src": str(d), "dst": str(s), "made": made}
    st.checked = True                       # the lines above looked
    return f"Moved {s.name} to {_short(d.parent)}" + (f" as {d.name}." if d.name != s.name else ".")


# ── Apps and windows ──────────────────────────────────────────────────────────

@tool("open_app",
      "Open an app, or bring it to the front. With file, open that document or folder in it.",
      {"app": {"type": "string", "description": "App name, e.g. Preview"},
       "file": {"type": "string", "description": "Optional full path of a document or folder"}}, ["app"])
def open_app(app: str, file: str = ""):
    args = ["/usr/bin/open", "-a", app]
    if file:
        p = _full(file)
        if not p.exists():
            return f"Tool error: there is no file at {p}."
        if not p.is_dir() and p.suffix.lower() not in OPENS:
            return f"Tool error: open_app doesn't open {p.suffix or 'this kind of'} files."
        args.append(str(p))
    r = run_child(args, timeout=15)
    if r.returncode != 0:
        return f"Tool error: {(r.stderr or 'it did not open').strip()[:200]}"
    end = time.monotonic() + 6
    while time.monotonic() < end:
        if in_front(app):
            computer.current_state().checked = True
            return f"{app} is open and in front."
        time.sleep(0.2)
    return f"Asked macOS to open {app}, but it is not in front yet. Look before you go on."


def in_front(app: str) -> bool:
    name = app.lower().removesuffix(".app")
    f = computer.probe.front_app().lower()
    if f.startswith(name + " (") or f"({name})" in f:
        return True
    pid = _pid(app)
    return bool(pid) and (a := ax.front()) is not None and a["pid"] == pid


def _pid(app: str) -> int | None:
    """A running app by its name on screen, its bundle ID, or the name of its .app (macOS may translate the first)."""
    name = app.lower().removesuffix(".app")
    for w in ax.windows():
        a = ax.app_of(w["pid"])
        if name in (a["name"].lower(), w["owner"].lower(), a["bundle"].lower(), _bundle_name(w["pid"])):
            return w["pid"]
    return None


def _bundle_name(pid) -> str:
    try:
        import AppKit
        url = AppKit.NSRunningApplication.runningApplicationWithProcessIdentifier_(pid).bundleURL()
        return Path(str(url.path())).stem.lower()
    except Exception:
        return ""


def _window(app: str, wait: float = 0):
    """The app's front window. wait: seconds an app that was just opened gets to make one."""
    end = time.monotonic() + wait
    while (pid := _pid(app)) is None and time.monotonic() < end:
        time.sleep(0.2)
    if pid is None:
        raise computer.ControlError(f"{app} has no window open.")
    root = ax._root(pid)
    win = ax.attr(root, "AXFocusedWindow") or ax.attr(root, "AXMainWindow") or next(iter(ax.attr(root, "AXWindows") or []), None)
    if win is None or not ax.frame_of(win):
        raise computer.ControlError(f"{app} has no window that can be moved.")
    if ax.attr(win, "AXFullScreen"):
        raise computer.ControlError(f"{app} is in full screen. Leave full screen first.")
    return win


def _usable() -> list[float]:
    """The main display without the menu bar and the Dock."""
    import AppKit
    s = AppKit.NSScreen.screens()[0]
    f, v = s.frame(), s.visibleFrame()
    return [float(v.origin.x), float(f.size.height - v.origin.y - v.size.height), float(v.size.width), float(v.size.height)]


def _set_frame(win, frame) -> list[float]:
    AS = ax._as()
    pos  = AS.AXValueCreate(AS.kAXValueCGPointType, (frame[0], frame[1]))
    size = AS.AXValueCreate(AS.kAXValueCGSizeType, (frame[2], frame[3]))
    for name, v in (("AXPosition", pos), ("AXSize", size), ("AXPosition", pos), ("AXSize", size)):    # macOS limits each by the other
        AS.AXUIElementSetAttributeValue(win, name, v)
    time.sleep(0.25)
    return ax.frame_of(win)


HALVES = {"left": (0, 0.5), "right": (0.5, 0.5), "full": (0, 1)}


@tool("place_window",
      "Put an app's front window on the left half, the right half, or all of the main display. Closes nothing.",
      {"app": {"type": "string"}, "where": {"type": "string", "enum": list(HALVES)}}, ["app", "where"])
def place_window(app: str, where: str):
    def go():
        computer._need("accessibility")
        win, (x, y, w, h) = _window(app, wait=4), _usable()
        before, (at, part) = ax.frame_of(win), HALVES[where]
        want = [x + w * at, y, w * part, h]
        got = _set_frame(win, want)
        if not got or got == before != want:
            raise computer.ControlError(f"{app} didn't let its window be moved.")
        st = computer.current_state()
        st.undo = {"do": "window", "app": app, "frame": before}
        st.checked = True
        name = {"left": "on the left half", "right": "on the right half", "full": "filling the screen"}[where]
        close = abs(got[0] - want[0]) < 30 and abs(got[2] - want[2]) < 60
        return f"{app} is {name}." if close else f"{app} moved, but it can't get that size. It is now {got[2]:.0f} × {got[3]:.0f}."
    return computer._guard(go)


# ── Undo ──────────────────────────────────────────────────────────────────────

def _undo_move(u):
    src, dst = Path(u["src"]), Path(u["dst"])
    if not os.path.lexists(src):
        raise CantUndo(f"{src.name} isn’t in {src.parent.name} any more.")
    try:
        place_file(src, dst)
    except FileExistsError:
        raise CantUndo(f"There is another {dst.name} in {dst.parent.name} now.") from None
    except OSError as e:
        raise CantUndo(f"{src.name} can’t be moved back: {e.strerror}.") from None
    _drop(u.get("made") or [])
    return f"{dst.name} is back in {dst.parent.name}."


def _undo_note(u):
    p = Path(u["path"])
    if not p.exists():
        raise CantUndo(f"The note {p.stem} isn’t there any more.")
    text = p.read_text()
    if u.get("new"):
        if text != u["added"]:
            raise CantUndo(f"The note {p.stem} was changed since, so it stays.")
        p.unlink()
        return f"The new note {p.stem} is gone again."
    if not text.endswith(u["added"]):
        raise CantUndo(f"The note {p.stem} was changed since, so it stays.")
    p.write_text(text[:len(text) - len(u["added"])])
    return f"Took the last lines out of {p.stem} again."


def _undo_window(u):
    try:
        _set_frame(_window(u["app"]), u["frame"])
    except computer.ControlError as e:
        raise CantUndo(str(e)) from None
    return f"{u['app']} is back where it was."


def _undo_volume(u):
    r = subprocess.run(["osascript", "-e", f"set volume output volume {int(u['level'])}"], capture_output=True, timeout=10)
    if r.returncode != 0:
        raise CantUndo("The volume can’t be changed right now.")
    return f"The volume is back at {int(u['level'])}."


_UNDO = {"move": _undo_move, "note": _undo_note, "window": _undo_window, "volume": _undo_volume}


def volume() -> int | None:
    r = subprocess.run(["osascript", "-e", "output volume of (get volume settings)"], capture_output=True, text=True, timeout=10)
    return int(r.stdout) if r.stdout.strip().isdigit() else None


def reverse(row: dict) -> str:
    u = json.loads(row["undo_json"])
    said = _UNDO[u["do"]](u)
    approvals.update(row["id"], undone_at=approvals.now())
    return said


def undo_last() -> str:
    rows = approvals.rows("undo_json IS NOT NULL AND undone_at IS NULL", limit=1)
    if not rows:
        return "There is nothing NEXT can undo."
    try:
        return "Undone. " + reverse(rows[0])
    except CantUndo as e:
        return f"NEXT can’t undo that. {e}"


def undo_task(task_id: str = "") -> str:
    """Everything one task did, newest first."""
    if not task_id:
        last = approvals.rows("undo_json IS NOT NULL AND undone_at IS NULL", limit=1)
        if not last:
            return "There is nothing NEXT can undo."
        task_id = last[0]["task_id"]
    done, failed = [], []
    for row in approvals.rows("undo_json IS NOT NULL AND undone_at IS NULL AND task_id = ?", (task_id,), limit=500):
        try:
            done.append(reverse(row))
        except CantUndo as e:
            failed.append(str(e))
    if not done and not failed:
        return "That was already undone."
    n = len(done)
    out = ("Undone. " + done[0] if n == 1 else f"Undone: {n} steps.") if n else "Nothing was undone."
    return out + (" Not undone: " + " ".join(failed[:3]) if failed else "")


@tool("undo",
      "Reverse NEXT's own last action that can be reversed (a file move, a new note, a window, the volume). "
      "all: everything the last task did. Only when Steve asks.",
      {"all": {"type": "boolean", "default": False}})
def undo(all: bool = False):
    out = undo_task() if all else undo_last()
    computer.current_state().checked = True
    return out if out.startswith("Undone") else f"Tool error: {out}"


# ── The log: this Mac only, see main._LOCAL_ONLY ──────────────────────────────

router = APIRouter()


@router.get("/api/actions")
def list_actions(limit: int = 40):
    out = []
    for r in approvals.rows("1", limit=max(1, min(limit, 200))):
        out.append({**{k: r[k] for k in ("id", "ts", "task_id", "agent", "tool", "tier", "decided_by", "result", "undone_at")},
                    "verified": bool(r["verified"]), "inputs": r["inputs_json"][:300], "can_undo": bool(r["undo_json"]) and not r["undone_at"]})
    return {"actions": out}


@router.get("/api/actions/export")
def export_actions():
    body = json.dumps(approvals.rows("1", limit=1_000_000), ensure_ascii=False, indent=1)
    return Response(body, media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="next-actions.json"'})


@router.delete("/api/actions")
def delete_actions():
    return {"deleted": approvals.delete_all()}


@router.post("/api/actions/{aid}/undo")
def undo_one(aid: str):
    rows = approvals.rows("id = ? AND undo_json IS NOT NULL AND undone_at IS NULL", (aid,), limit=1)
    if not rows:
        return JSONResponse({"error": "This can’t be undone, or it already was."}, status_code=404)
    try:
        return {"text": reverse(rows[0])}
    except CantUndo as e:
        return JSONResponse({"error": str(e)}, status_code=409)
