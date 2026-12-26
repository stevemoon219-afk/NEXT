"""Risk tiers for every tool call. Plain code: no model, no network.

tools.execute() calls check() before anything runs. The model can't lower a tier, and no tool
may edit this file. These patterns catch mistakes, not a determined attacker, so anything
unknown asks instead of running.
"""
import json
import re
import shlex
from dataclasses import dataclass
from pathlib import Path, PurePath

READ, REVERSIBLE, ASK, HIGH, NEVER = range(5)

# Files whose contents must never reach the model.
SECRET = re.compile(r"(?<!\w)\.env(?!\.example\b)(rc)?\b|\.ssh\b|\.aws\b|\.gnupg\b|\.netrc\b|\.npmrc\b|\.pypirc\b"
                    r"|\.git-credentials\b|\.docker/config\.json|\.kube/config|\.config/gh\b"
                    r"|\bid_(rsa|dsa|ecdsa|ed25519)\b|\.\w*sh_history\b|\.(python|node_repl|psql|sqlite)_history\b"
                    r"|\.next/\w*\.db\b|Library/Keychains|login\.keychain|Login Data|Cookies\.binarycookies"
                    r"|(Chrome|Chromium|Brave-Browser|Edge|Firefox)\b.*\bcookies\b", re.I)
# The gate itself, its answers and the rules it relies on.
PROTECTED = re.compile(r"\b(policy|approvals|guard|guard_rules|origin_guard)\.py\b|\bguard\.json\b|\b(ask|observed|actions|recipes)\.py\b|\.next/(recipe|theses)|\bthesis/\w+\.py\b|\bextension/(manifest|worker|content|blocked)\b|backend/(tools|overlay)\.py\b|\bprompts/(modes/|thesis/|\w+\.md)|backend/prompts\b"
                       r"|/api/(approvals|control|overlay|guard|recipes|actions|thesis)\b", re.I)
SHELL_READ = {"ls", "pwd", "cat", "head", "tail", "wc", "grep", "stat", "file", "du", "df", "date",
              "whoami", "uname", "sw_vers", "ps", "mdfind", "mdls", "which", "echo", "sort", "cut"}
SYSTEM_BIN = {".", "/bin", "/usr/bin", "/usr/sbin", "/sbin"}      # "." is a bare name such as `ls`
SHELL_HIGH = re.compile(r"\b(sudo|rm|rmdir|dd|mkfs|diskutil|chmod|chown|csrutil|spctl|security|tccutil"
                        r"|launchctl|kill|killall|pkill|shutdown|reboot)\b|\s-delete\b")
SCRIPT_SAFE = re.compile(r'\s*(tell application "[^"\n]+" to (activate|play|pause|playpause)'
                         r"|set volume output volume \d{1,3})\s*", re.I)
RISKY_LABEL = re.compile(r"\b(send|submit|post|publish|share|install|sign out|replace|allow)\b"
                         r"|보내기|제출|게시|공유|설치|허용", re.I)
HIGH_LABEL = re.compile(r"\b(buy|pay|purchase|place order|erase|delete|empty trash)\b"
                        r"|구매|결제|주문|삭제|지우기", re.I)


def _writes(words: list[str]) -> bool:
    """Read-only commands that can still change something or show another program's secrets."""
    name, args = PurePath(words[0]).name, words[1:]
    if name == "sort":           # -o writes a file; --compress-program runs one
        return any(re.match(r"-[A-Za-z]*o|--o|--c", a) for a in args)
    if name == "date":           # anything but a format or a display option sets the clock
        return any(not a.startswith("+") and a not in ("-u", "-R", "-I") for a in args)
    if name == "file":           # -C compiles a magic file
        return any(re.match(r"-[A-Za-z]*C|--compile", a) for a in args)
    if name == "ps":             # `ps eww` and `ps -E` print environment variables, keys included
        return any(re.match(r"[A-Za-z]*e|-[A-Za-z]*E", a) for a in args)
    return False


def shell_tier(cmd: str) -> int:
    if SECRET.search(cmd):
        return NEVER
    tier = _shell_tier(cmd)
    return NEVER if tier > READ and PROTECTED.search(cmd) else tier


def _shell_tier(cmd: str) -> int:
    if SHELL_HIGH.search(cmd):
        return HIGH
    if re.search(r"[`$<>(){}\n\r]", cmd):        # redirects and substitutions can hide anything
        return ASK
    if re.search(r"[*?\[]", cmd):                # `cat .en*` would slip past SECRET
        return ASK
    for part in re.split(r"\|\||&&|[;|&]", cmd):
        try:
            words = shlex.split(part)
        except ValueError:                       # a quoted | or ; was split: don't guess
            return ASK
        if not words:
            continue
        if SECRET.search(" ".join(words)):       # quotes or backslashes inside a name: .e''nv
            return NEVER
        prog = PurePath(words[0])
        if prog.name not in SHELL_READ or str(prog.parent) not in SYSTEM_BIN or words[0].startswith("."):
            return ASK
        if _writes(words):
            return ASK
    return READ


def script_tier(src: str) -> int:
    if SECRET.search(src) or PROTECTED.search(src):
        return NEVER
    if SCRIPT_SAFE.fullmatch(src):
        return REVERSIBLE
    return HIGH if SHELL_HIGH.search(src) or HIGH_LABEL.search(src) else ASK


def label_tier(label: str) -> int:
    if HIGH_LABEL.search(label or ""):
        return HIGH
    return ASK if RISKY_LABEL.search(label or "") else REVERSIBLE


def move_tier(src: str, dst: str) -> tuple[int, str]:
    """Moves inside Steve's own folders can be undone. Hidden folders, Library, apps and other places ask."""
    home = Path.home().resolve()

    def ordinary(p: Path) -> bool:
        if p.is_relative_to("/Volumes"):
            return len(p.parts) > 3 and not any(x.startswith(".") for x in p.parts)
        if not p.is_relative_to(home):
            return False
        parts = p.relative_to(home).parts
        if not parts or any(x.startswith(".") or x.lower().endswith(".app") for x in parts):
            return False
        return parts[0] != "Library" or parts[1:2] == ("Mobile Documents",)
    s, d = Path(src).expanduser(), Path(dst).expanduser()
    s, d = s.parent.resolve() / s.name, d.resolve()
    if any(SECRET.search(f"{p}{end}") or PROTECTED.search(f"{p}{end}") for p in (s, d) for end in ("", f"/{s.name}")):
        return NEVER, "This would move a secret file or part of NEXT's own safety rules."
    if s.is_relative_to(Path(__file__).resolve().parent.parent):
        return ASK, "This file is part of NEXT."
    if not (ordinary(s) and ordinary(d)):
        return ASK, "This is outside your own folders."
    if s.parent == home and s.is_dir():
        return ASK, "This is one of your main folders."
    return REVERSIBLE, ""


# ── One decision per tool call ────────────────────────────────────────────────

@dataclass(frozen=True)
class Decision:
    tier: int
    reason: str
    summary: str            # exactly what will happen, shown to Steve
    title: str = ""
    target: str = ""        # what a click would land on; checked again after approval


READ_TOOLS = {"screenshot", "ui_elements", "control_status", "obsidian_read", "obsidian_search",
              "obsidian_list", "web_search", "search_image", "spotify", "disagree",
              "settle_disagreement", "calculate", "lesson_step", "show_plan", "draft_recipe"}
REVERSIBLE_TOOLS = {"remember", "obsidian_append", "clipboard_write", "move_mouse", "scroll",
                    "set_agents", "run_agents", "place_window", "undo", "run_recipe"}
TARGETED = {"click", "press_element", "press_key", "type_text"}       # the target can change while Steve decides

CHAT_APPS = re.compile(r"messages|메시지|mail|kakaotalk|카카오톡|discord|slack|MobileSMS|whatsapp|telegram", re.I)
TERMINALS = re.compile(r"terminal|터미널|iterm|warp|ghostty|kitty|alacritty", re.I)
BROWSERS  = re.compile(r"safari|chrome|firefox|\barc\b|company\.thebrowser|edge|brave|opera", re.I)
FORM_ROLES = {"AXTextField", "AXComboBox", "AXSearchField", "AXSecureTextField"}

TEXT_ROLES = {"AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"}      # a click only puts the cursor there

TITLES = {
    "run_shell": "Run a command", "run_applescript": "Run an AppleScript", "click": "Click",
    "press_element": "Press a control", "press_key": "Press a key", "type_text": "Type text", "drag": "Drag",
    "obsidian_write": "Overwrite a note", "forget": "Delete from memory", "update_config": "Change settings",
    "update_system_prompt": "Rewrite the system prompt", "fetch_url": "Open a web address",
    "clipboard_read": "Read the clipboard", "move_file": "Move a file", "start_thesis": "Start a thesis (costs money)",
}


def _return_tier(probe) -> tuple[int, str, str]:
    app, role = probe.front_app(), probe.focused_role()
    where = f"{app}|{role}"
    if CHAT_APPS.search(app):
        return ASK, "Return can send a message in this app.", where
    if role is None:
        return ASK, "NEXT can't tell what has keyboard focus.", where
    if role in FORM_ROLES or (role == "AXTextArea" and BROWSERS.search(app)):
        return ASK, "Return can submit this form.", where
    return REVERSIBLE, "", where


def _key_tier(keys: str, probe) -> tuple[int, str, str]:
    parts = [p.strip().lower() for p in re.split(r"[+\-](?=.)", keys.strip()) if p.strip()]
    key, mods = (parts[-1] if parts else ""), set(parts[:-1])
    if key in ("return", "enter"):
        return _return_tier(probe)
    if mods & {"cmd", "command"}:
        if key in ("delete", "backspace"):
            return ASK, "This shortcut can delete the selection.", probe.front_app()
        if key == "d" and "shift" in mods and CHAT_APPS.search(probe.front_app()):
            return ASK, "This shortcut sends the message in Mail.", probe.front_app()
    return REVERSIBLE, "", ""


def _base(name: str, i: dict, probe) -> tuple[int, str, str, str]:
    """(tier, reason, summary, target) before the remote rule."""
    text = json.dumps(i, ensure_ascii=False, indent=2)

    if name == "run_shell":
        cmd = str(i.get("command", ""))
        t = shell_tier(cmd)
        return t, {NEVER: "This would open a secret file or change NEXT's own safety rules.",
                   HIGH: "This command can permanently delete or change something.",
                   ASK: "This command may change files or reach the network."}.get(t, ""), cmd, ""
    if name == "run_applescript":
        src = str(i.get("script", ""))
        t = script_tier(src)
        return t, {NEVER: "This would open a secret file or change NEXT's own safety rules.",
                   HIGH: "This script can permanently delete or change something.",
                   ASK: "This script controls an app."}.get(t, ""), src, ""
    if name == "read_file":
        path = str(i.get("path", ""))
        full = str(Path(path).expanduser().resolve())
        if SECRET.search(path) or SECRET.search(full):
            return NEVER, "This file holds passwords, keys or private history.", full, ""
        return READ, "", full, ""
    if name == "move_file":
        t, why = move_tier(str(i.get("src", "")), str(i.get("dst", "")))
        return t, why, f"Move {i.get('src')}\nto {i.get('dst')}", ""
    if name == "open_app":
        if SECRET.search(str(Path(str(i.get("file") or "")).expanduser().resolve())):
            return NEVER, "This file holds passwords, keys or private history.", text, ""
        return READ, "", text, ""
    if name in ("obsidian_write", "obsidian_append"):
        p = probe.vault_path(str(i.get("path", "")))
        if p is None:
            return NEVER, "That path is outside the Obsidian vault.", str(i.get("path", "")), ""
        body = f"{p}\n\n{i.get('content', '')}"
        if name == "obsidian_write" and p.exists():
            return ASK, "A note with this name already exists and would be replaced.", body, ""
        return REVERSIBLE, "", body, ""
    if name == "update_system_prompt":
        return HIGH, "This changes how NEXT behaves from now on.", str(i.get("new_text", "")), ""
    if name in ("forget", "update_config"):
        return ASK, "This changes what NEXT remembers or how it runs.", text, ""

    if name == "press_element":
        label, app = str(i.get("name", "")), str(i.get("app") or "") or probe.front_app()
        return label_tier(label), f"The control is named “{label}”.", f"Press “{label}” in {app or 'the front app'}", app
    if name == "click":
        label, role, app = probe.label_at(i.get("x"), i.get("y"))
        target = f"{app}|{role}|{label}"
        if label is None:
            return ASK, "NEXT can't tell what is at that point.", f"Click at ({i.get('x')}, {i.get('y')})", target
        expect = str(i.get("expect") or "")
        if not label and role not in TEXT_ROLES:
            return max(ASK, label_tier(expect)), "Unknown target: this control has no name, so NEXT can't tell what it does.", \
                f"Click something without a name in {app}" + (f" (NEXT expects “{expect}”)" if expect else ""), target
        return max(label_tier(label), label_tier(expect)), f"The control is named “{label}”.", f"Click “{label or role}” in {app}", target
    if name == "press_key":
        t, why, target = _key_tier(str(i.get("keys", "")), probe)
        return t, why, f"Press {i.get('keys')} in {probe.front_app() or 'the front app'}", target
    if name == "type_text":
        app, typed = probe.front_app(), str(i.get("text", ""))
        summary = f"Type in {app or 'the front app'}:\n{typed}"
        if TERMINALS.search(app):
            return ASK, "Typing in a terminal can run commands.", summary, app
        if re.search(r"[\n\r]", typed):              # a typed line break presses Return
            t, why, target = _return_tier(probe)
            return t, why, summary, target
        return REVERSIBLE, "", summary, ""

    if name in READ_TOOLS or name.startswith(("list_", "get_")):
        return READ, "", text, ""
    if name in REVERSIBLE_TOOLS:
        return REVERSIBLE, "", text, ""
    return ASK, "NEXT has no rule for this tool, so it asks.", text, ""


def check(name: str, inputs: dict, state, probe) -> Decision:
    """probe answers questions about the Mac: label_at, front_app, focused_role, vault_path."""
    tier, reason, summary, target = _base(name, inputs or {}, probe)
    if getattr(state, "remote", False) and tier < HIGH:
        tier += 1
        reason = reason or "This was asked for from another device."
    return Decision(tier, reason, summary, TITLES.get(name, name.replace("_", " ").capitalize()), target)
