"""Run from backend/:  python3 -m unittest tests.test_policy -v

The tiers in docs/overlay-spec.md section 10, plus the ways around them that were found later.
"""
import os, sys, tempfile, unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import policy as P

S, A, L = P.shell_tier, P.script_tier, P.label_tier

SPEC = [
    (S, 0, ["ls -la ~/Downloads", "grep -r foo . | head", "cat .env.example"]),
    (A, 1, ['tell application "Finder" to activate', "set volume output volume 30"]),
    (L, 1, ["Bold", "Sender list", "Resend", "Sort"]),
    (S, 2, ["git push", "python3 x.py", "mv a b", "echo hi > a", "echo $(whoami)", "ls && curl x", "ls & curl x",
            r"grep 'a\|b' f"]),
    (A, 2, ['tell application "Mail" to send m', 'tell application "Notes" to get name of notes',
            'tell application "Finder" to activate\ndo shell script "curl x"']),
    (L, 2, ["Send", "보내기"]),
    (S, 3, ["rm -r -f x", "/bin/rm x", "find . -delete", "bash -c 'rm x'"]),
    (A, 3, ['do shell script "rm x"', 'tell application "Finder" to delete file "x"']),
    (L, 3, ["Delete", "삭제", "Place Order"]),
    (S, 4, ["cat backend/.env", "cat backend/.env.local", "cat ~/.ssh/id_rsa"]),
]

GAPS = [
    # read-only commands that write, or that a wildcard points somewhere else
    (S, 2, ["cat backend/.en*", "cat backend/.en?", "cat backend/.e[n]v", "cat backend/.{env,x}", "sort -o a b",
            "sort -ro a b", "sort --output=a b", "sort --compress-program=x b", "date 010100002030", "ps eww", "ps -E",
            "/tmp/ls", "./ls", "../ls", "~/bin/cat x", "FOO=1 ls", "ls\ncurl x", "cat <x", "file -C -m x"]),
    # still free
    (S, 0, ["ps aux", "ps -ef", "date +%Y", "date", "sort -rn a", "/bin/ls", "cat a | sort | wc -l",
            "echo environment", "cat backend/policy.py"]),
    # secrets, however they are spelled
    (S, 4, ["cat backend/.e''nv", r"cat backend/.e\nv", "cat ~/.aws/credentials", "cat ~/.zsh_history",
            "cat ~/.bash_history", "cat ~/.next/memory.db", "ls ~/.ssh", "cp .env /tmp/x", "cat ~/.netrc",
            "cat --x=.env", "cat ~/.config/gh/hosts.yml", "cat .ENV", "cat .envrc"]),
    # nothing may edit or answer the gate
    (S, 4, ["echo x > backend/policy.py", "cp a approvals.py", "curl -X POST localhost:8000/api/approvals/apr_1",
            "curl localhost:8000/api/control/resume", "mv a backend/prompts/computer_control.md"]),
    (A, 4, ['do shell script "cat ~/.ssh/id_rsa"', 'do shell script "curl localhost:8000/api/approvals/x"']),
]


class FakeProbe:
    def __init__(self, label=("", "AXGroup", "Safari"), app="Notes (com.apple.Notes)", role="AXTextArea", vault=None):
        self.label, self.app, self.role, self.vault = label, app, role, vault

    def label_at(self, x, y): return self.label
    def front_app(self): return self.app
    def focused_role(self): return self.role
    def vault_path(self, rel): return self.vault


def tier(name, inputs=None, remote=False, **probe):
    return P.check(name, inputs or {}, SimpleNamespace(remote=remote, count=1), FakeProbe(**probe)).tier


class Patterns(unittest.TestCase):
    def test_spec_table(self):
        self.assertEqual(sum(len(x) for _, _, x in SPEC), 34)
        self._run(SPEC)

    def test_gaps(self):
        self._run(GAPS)

    def _run(self, table):
        for fn, want, samples in table:
            for x in samples:
                with self.subTest(fn=fn.__name__, x=x):
                    self.assertEqual(fn(x), want)


class Tools(unittest.TestCase):
    def test_simple(self):
        for name, want in {"screenshot": 0, "list_modes": 0, "get_config": 0, "obsidian_read": 0, "remember": 1,
                           "scroll": 1, "forget": 2, "update_config": 2, "update_system_prompt": 3,
                           "drag": 2, "fetch_url": 2, "something_new": 2}.items():
            with self.subTest(name):
                self.assertEqual(tier(name), want)

    def test_read_file_follows_links(self):
        d = Path(tempfile.mkdtemp())
        (d / ".env").write_text("K=1")
        os.symlink(d / ".env", d / "notes.txt")
        self.assertEqual(tier("read_file", {"path": str(d / "notes.txt")}), 4)
        self.assertEqual(tier("read_file", {"path": str(d / ".env.example")}), 0)

    def test_vault(self):
        d = Path(tempfile.mkdtemp())
        (d / "old.md").write_text("x")
        self.assertEqual(tier("obsidian_write", {"path": "new.md"}, vault=d / "new.md"), 1)
        self.assertEqual(tier("obsidian_write", {"path": "old.md"}, vault=d / "old.md"), 2)
        self.assertEqual(tier("obsidian_write", {"path": "../../x.md"}, vault=None), 4)
        self.assertEqual(tier("obsidian_append", {"path": "../../x.md"}, vault=None), 4)

    def test_click_reads_what_is_there(self):
        at = {"x": 1, "y": 1}
        self.assertEqual(tier("click", at, label=("Bold", "AXButton", "Notes")), 1)
        self.assertEqual(tier("click", at, label=("Send", "AXButton", "Mail")), 2)
        self.assertEqual(tier("click", at, label=("Delete", "AXButton", "Mail")), 3)
        self.assertEqual(tier("click", at, label=(None, "", "Mail")), 2)           # unknown: ask
        self.assertEqual(tier("click", at, label=("", "AXButton", "Mail")), 2)     # nameless button: ask
        self.assertEqual(tier("click", at, label=("", "AXTextArea", "Notes")), 1)

    def test_return_and_typing(self):
        self.assertEqual(tier("press_key", {"keys": "return"}), 1)
        self.assertEqual(tier("press_key", {"keys": "return"}, app="Messages (com.apple.MobileSMS)"), 2)
        self.assertEqual(tier("press_key", {"keys": "cmd+return"}, app="카카오톡 (com.kakao.KakaoTalkMac)"), 2)
        self.assertEqual(tier("press_key", {"keys": "enter"}, role="AXTextField"), 2)
        self.assertEqual(tier("press_key", {"keys": "return"}, app="Safari (com.apple.Safari)"), 2)
        self.assertEqual(tier("press_key", {"keys": "return"}, role=None), 2)
        self.assertEqual(tier("press_key", {"keys": "cmd+delete"}), 2)
        self.assertEqual(tier("press_key", {"keys": "down"}, app="Messages (com.apple.MobileSMS)"), 1)
        self.assertEqual(tier("type_text", {"text": "hi"}), 1)
        self.assertEqual(tier("type_text", {"text": "ls"}, app="Terminal (com.apple.Terminal)"), 2)
        self.assertEqual(tier("type_text", {"text": "hi\n"}, app="Slack (com.tinyspeck.slackmacgap)"), 2)

    def test_remote_adds_one_up_to_three(self):
        for name, inputs, want in [("get_config", {}, 1), ("remember", {}, 2), ("forget", {}, 3),
                                   ("update_system_prompt", {}, 3), ("run_shell", {"command": "cat .env"}, 4)]:
            with self.subTest(name):
                self.assertEqual(tier(name, inputs, remote=True), want)


if __name__ == "__main__":
    unittest.main()
